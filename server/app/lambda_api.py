"""The web side of the AWS Lambda service, behind a function URL.

    POST /jobs              body: {"size": n, "token": "..."}
                                               -> 202 {"id": "...", "upload": {url, fields}}
    GET  /jobs/<id>                            -> status, page progress, warnings, error
    GET  /jobs/<id>/result                     -> the MusicXML once the job is done
    GET  /healthz                              -> {"ok": true}

The PDF does not pass through here: the browser sends it straight to S3 with the form it is
given, and that upload starts the worker (lambda_worker.py). The answers about jobs are the
same as service.py gives. CORS is handled by the function URL.

Unless PUBLIC is "true", every path must start with /<ACCESS_KEY>, which keeps a test deployment
private. Without a key, a deployment that is not public answers nobody.

If TURNSTILE_PARAMETER is set, an upload also needs the token of a passed robot check
(turnstile.py).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from app import turnstile
from app.cloud_store import (
    LIFETIME_SECONDS,
    MAX_UPLOAD_BYTES,
    MONTH_SPENT,
    MONTHLY_SECONDS,
    WORKER_TIMEOUT_SECONDS,
    Store,
    month_of,
    monthly_seconds,
    result_key,
)

JOB_PATH = re.compile(r"^/jobs/([0-9a-f]{32})(/result)?$")
XML_TYPE = "application/vnd.recordare.musicxml+xml"
UPLOAD_SECONDS = 5 * 60
CHECK_FAILED = "The robot check failed. Try again."
CHECK_UNAVAILABLE = "The robot check is not available. Try again later."


@dataclass(frozen=True)
class Settings:
    uploads_per_hour: int = 6
    """For each address."""
    uploads_per_day: int = 50
    """For everyone together: the cap on what a bad day can cost."""
    monthly_seconds: int = MONTHLY_SECONDS
    """Reading time for everyone together each month."""
    public: bool = False
    """Anyone may use the service. It has to be asked for."""
    access_key: str = ""

    @classmethod
    def from_env(cls) -> Settings:
        defaults = cls()
        return cls(
            uploads_per_hour=int(
                os.environ.get("UPLOADS_PER_HOUR", defaults.uploads_per_hour)
            ),
            uploads_per_day=int(
                os.environ.get("UPLOADS_PER_DAY", defaults.uploads_per_day)
            ),
            monthly_seconds=monthly_seconds(),
            public=os.environ.get("PUBLIC") == "true",
            access_key=os.environ.get("ACCESS_KEY", ""),
        )


def _answer(status: int, body: Any, content_type: str = "application/json") -> dict:
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": content_type,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
            "Referrer-Policy": "no-referrer",
            "Strict-Transport-Security": "max-age=63072000",
        },
        "body": body if isinstance(body, str) else json.dumps(body),
    }


def _error(status: int, message: str) -> dict:
    return _answer(status, {"error": message})


class Api:
    def __init__(
        self,
        store: Store,
        settings: Settings,
        clock=time.time,
        robot_check: Callable[[object], bool] | None = None,
    ) -> None:
        self._store = store
        self._settings = settings
        self._clock = clock
        self._robot_check = robot_check

    def handle(self, event: dict) -> dict:
        request = event["requestContext"]["http"]
        method, path = request["method"], event.get("rawPath", "/")
        if not self._settings.public:
            key = self._settings.access_key
            given, _, rest = path.lstrip("/").partition("/")
            if not key or not hmac.compare_digest(given.encode(), key.encode()):
                return _error(404, "Not found.")
            path = f"/{rest}"

        if method == "GET" and path == "/healthz":
            return _answer(200, {"ok": True})
        if method == "POST" and path == "/jobs":
            return self._create(event, request.get("sourceIp", "unknown"))
        found = JOB_PATH.match(path)
        if method == "GET" and found:
            return (self._result if found[2] else self._status)(found[1])
        return _error(404, "Not found.")

    def _create(self, event: dict, address: str) -> dict:
        try:
            body = event.get("body") or ""
            if event.get("isBase64Encoded"):
                body = base64.b64decode(body)
            asked = json.loads(body)
            size = asked["size"]
            if type(size) is not int:
                raise ValueError("size")
        except (ValueError, KeyError, TypeError):
            return _error(400, "Say how large the file is.")
        if size < 1:
            return _error(400, "The file is empty.")
        if size > MAX_UPLOAD_BYTES:
            return _error(
                413, f"The file is larger than {MAX_UPLOAD_BYTES // 2**20} MB."
            )

        now = int(self._clock())
        # Say so before the file is sent. The worker is what holds to the limit.
        room = self._settings.monthly_seconds - WORKER_TIMEOUT_SECONDS
        if self._store.used(month_of(now)) > room:
            return _error(503, MONTH_SPENT)
        # Before counting, so that robots turned away do not use up the day's uploads.
        if self._robot_check:
            try:
                if not self._robot_check(asked.get("token")):
                    return _error(403, CHECK_FAILED)
            except turnstile.CheckUnavailable:
                return _error(503, CHECK_UNAVAILABLE)
        # The address is only needed to count, so a digest of it is enough.
        who = hashlib.sha256(address.encode()).hexdigest()[:32]
        expires = now + LIFETIME_SECONDS
        if not self._store.count(
            f"ip#{who}#{now // 3600}", self._settings.uploads_per_hour, expires
        ):
            return _error(429, "Too many uploads. Try again later.")
        if not self._store.count(
            f"day#{now // 86400}", self._settings.uploads_per_day, expires
        ):
            return _error(503, "Today's limit has been reached. Try again tomorrow.")

        job_id = secrets.token_hex(16)
        self._store.create(job_id, now)
        form = self._store.upload_form(job_id, UPLOAD_SECONDS)
        return _answer(202, {"id": job_id, "upload": form})

    def _status(self, job_id: str) -> dict:
        job = self._store.get(job_id)
        if job is None:
            return _error(404, "Not found.")
        status = job["state"]
        error = job.get("error", "")
        # A worker that was cut off leaves its job running for ever.
        if (
            status == "running"
            and self._clock() - int(job["started"]) > WORKER_TIMEOUT_SECONDS + 30
        ):
            status, error = "error", "Reading this score took too long."
        body: dict = {"status": status}
        if job.get("pages_total"):
            body["page"] = int(job.get("pages_done", 0))
            body["pages"] = int(job["pages_total"])
        if job.get("warnings"):
            body["warnings"] = list(job["warnings"])
        if error:
            body["error"] = error
        return _answer(200, body)

    def _result(self, job_id: str) -> dict:
        job = self._store.get(job_id)
        if job is None:
            return _error(404, "Not found.")
        if job["state"] != "done":
            return _error(409, "Not ready.")
        return _answer(200, self._store.read(result_key(job_id)).decode(), XML_TYPE)


_api: Api | None = None


def handler(event: dict, context: Any = None) -> dict:
    global _api
    _api = _api or Api(
        Store.from_env(), Settings.from_env(), robot_check=turnstile.from_env()
    )
    return _api.handle(event)

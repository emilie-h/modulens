"""The production web service: PDF score in, MusicXML out.

    POST /jobs              body: the PDF bytes   -> 202 {"id": "..."}
    GET  /jobs/<id>                               -> status, page progress, warnings, error
    GET  /jobs/<id>/result                        -> the MusicXML once the job is done
    GET  /healthz                                 -> {"ok": true}
    GET  /source                                  -> where the source code of this service is

Run with one worker, because jobs are kept in memory and the recogniser needs about 1.7 GB:

    uvicorn app.service:create_app --factory --host 0.0.0.0 --port 8000

All settings come from environment variables, see Settings. Put it behind a reverse
proxy that terminates HTTPS, and set MODULENS_TRUST_PROXY=true only when one is there.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import FastAPI, Path, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.jobs import Jobs
from app.pdf import MAX_BYTES

LOG = logging.getLogger("modulens")
JOB_ID = r"^[0-9a-f]{32}$"
XML_TYPE = "application/vnd.recordare.musicxml+xml"


@dataclass(frozen=True)
class Settings:
    origins: tuple[str, ...] = ("http://localhost:5173", "http://localhost:4173")
    max_upload_bytes: int = MAX_BYTES
    uploads_per_hour: int = 6
    requests_per_minute: int = 120
    max_jobs: int = 20
    trust_proxy: bool = False
    source_url: str = "https://github.com/emilie-h/modulens"

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> Settings:
        env = dict(os.environ) if env is None else env
        defaults = cls()

        def number(name: str, default: int) -> int:
            return int(env.get(name, default))

        origins = tuple(
            o.strip() for o in env.get("MODULENS_ORIGINS", "").split(",") if o.strip()
        )
        return cls(
            origins=origins or defaults.origins,
            max_upload_bytes=number(
                "MODULENS_MAX_UPLOAD_MB", defaults.max_upload_bytes // 2**20
            )
            * 2**20,
            uploads_per_hour=number(
                "MODULENS_UPLOADS_PER_HOUR", defaults.uploads_per_hour
            ),
            requests_per_minute=number(
                "MODULENS_REQUESTS_PER_MINUTE", defaults.requests_per_minute
            ),
            max_jobs=number("MODULENS_MAX_JOBS", defaults.max_jobs),
            trust_proxy=env.get("MODULENS_TRUST_PROXY", "").lower() == "true",
            source_url=env.get("MODULENS_SOURCE_URL", defaults.source_url),
        )


class RateLimiter:
    """Allows `limit` hits per `window` seconds for each key. Kept in memory."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window: float) -> float:
        """Count a hit. Returns 0 when allowed, otherwise the seconds until it would be."""
        now = self._clock()
        with self._lock:
            recent = [t for t in self._hits.get(key, []) if now - t < window]
            if len(recent) >= limit:
                self._hits[key] = recent
                return window - (now - recent[0])
            recent.append(now)
            self._hits[key] = recent
            if len(self._hits) > 10_000:  # forget keys that have gone quiet
                self._hits = {
                    k: v for k, v in self._hits.items() if v and now - v[-1] < window
                }
            return 0.0


def client_address(request: Request, trust_proxy: bool) -> str:
    """
    The caller's address. Behind a proxy, use the last address in X-Forwarded-For, which
    is the one our own proxy added. Earlier ones are written by the caller and can be faked.
    """
    if trust_proxy:
        forwarded = request.headers.get("x-forwarded-for", "")
        last = forwarded.split(",")[-1].strip()
        if last:
            return last
    return request.client.host if request.client else "unknown"


def _error(
    status: int, message: str, headers: dict[str, str] | None = None
) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status, headers=headers)


def create_app(settings: Settings | None = None, jobs: Jobs | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    jobs = jobs or Jobs(max_jobs=settings.max_jobs)
    limiter = RateLimiter()

    # No interactive docs or schema: this is an internal API for the web app.
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.origins),
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        max_age=600,
    )

    @app.middleware("http")
    async def protect(request: Request, call_next):
        wait = limiter.hit(
            f"any:{client_address(request, settings.trust_proxy)}",
            settings.requests_per_minute,
            60,
        )
        if wait:
            return _error(
                429, "Too many requests.", {"Retry-After": str(int(wait) + 1)}
            )
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; frame-ancestors 'none'"
        )
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/healthz")
    def healthz() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/source")
    def source() -> dict[str, str]:
        # Some of the software this service runs is AGPL-3.0, which asks that people who
        # use it over a network can get the source.
        return {
            "source": settings.source_url,
            "license": "AGPL-3.0 components, see NOTICE.md",
        }

    @app.post("/jobs", status_code=202)
    async def upload(request: Request):
        limit = settings.max_upload_bytes
        too_large = _error(413, f"The file is larger than {limit // 2**20} MB.")
        declared = request.headers.get("content-length", "")
        if not declared.isdigit():
            return _error(411, "Send the PDF as the request body.")
        if int(declared) > limit:
            return too_large

        wait = limiter.hit(
            f"upload:{client_address(request, settings.trust_proxy)}",
            settings.uploads_per_hour,
            3600,
        )
        if wait:
            return _error(
                429,
                "Too many uploads. Try again later.",
                {"Retry-After": str(int(wait) + 1)},
            )

        data = bytearray()
        async for chunk in request.stream():  # stop early: the header can lie
            data += chunk
            if len(data) > limit:
                return too_large
        if not data:
            return _error(400, "The file is empty.")
        if b"%PDF-" not in data[:1024]:
            return _error(400, "The file is not a PDF.")

        job_id = jobs.submit(bytes(data))
        if job_id is None:
            return _error(
                503, "Busy. Try again in a few minutes.", {"Retry-After": "120"}
            )
        return {"id": job_id}

    @app.get("/jobs/{job_id}")
    def status(job_id: str = Path(pattern=JOB_ID)):
        job = jobs.get(job_id)
        if job is None:
            return _error(404, "Not found.")
        body: dict = {"status": job.status}
        if job.pages_total:
            body["page"], body["pages"] = job.pages_done, job.pages_total
        if job.warnings:
            body["warnings"] = job.warnings
        if job.error:
            body["error"] = job.error
        return body

    @app.get("/jobs/{job_id}/result")
    def result(job_id: str = Path(pattern=JOB_ID)):
        job = jobs.get(job_id)
        if job is None:
            return _error(404, "Not found.")
        if job.status != "done":
            return _error(409, "Not ready.")
        return Response(job.result, media_type=XML_TYPE)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, error: Exception) -> JSONResponse:
        return _error(
            404, "Not found."
        )  # a malformed job id is the same as an unknown one

    return app

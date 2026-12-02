"""A small HTTP API around the PDF recogniser, for running on your own machine.

    POST /jobs              body: the PDF bytes        -> 202 {"id": "..."}
    GET  /jobs/<id>                                    -> {"status": "queued|running|done|error", "page": 2, "pages": 6, "error": "..."}
    GET  /jobs/<id>/result                             -> the MusicXML, once the job is done

Recognition takes about 20 seconds a page, so the upload returns at once and the
page is read by a single background worker (the recogniser needs about 1.7 GB).

Uses only the standard library. It listens on 127.0.0.1 and nothing is written to disk
beyond the temporary folder that pdf.py removes. Jobs live in memory and expire.
Put a proper web framework, authentication and rate limits in front of it before it
is ever reachable from the internet.

Run from server/:  python -m app.api --port 8000
"""

from __future__ import annotations

import argparse
import json
import logging
import queue
import re
import secrets
import threading
import time
from collections.abc import Callable
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from app.pdf import MAX_BYTES, PdfError, bar_warnings, pdf_to_musicxml

LOG = logging.getLogger("modulens")
JOB_LIFETIME_SECONDS = 15 * 60
MAX_JOBS = 20
DEFAULT_ORIGINS = ("http://localhost:5173", "http://localhost:4173")
JOB_PATH = re.compile(r"^/jobs/([0-9a-f]{32})(/result)?$")


class Job:
    def __init__(self) -> None:
        self.status = "queued"
        self.pages_done = 0
        self.pages_total = 0
        self.error = ""
        self.warnings: list[str] = []
        self.result = b""
        self.created = time.monotonic()


class Jobs:
    """Holds the jobs and runs them one at a time on a background thread."""

    def __init__(self, convert: Callable[..., bytes] = pdf_to_musicxml) -> None:
        self._convert = convert
        self._jobs: dict[str, Job] = {}
        self._queue: queue.Queue[tuple[str, bytes]] = queue.Queue()
        self._lock = threading.Lock()
        threading.Thread(target=self._work, daemon=True).start()

    def submit(self, pdf: bytes) -> str | None:
        """Queue a PDF. Returns None when too many jobs are waiting."""
        with self._lock:
            self._expire()
            if len(self._jobs) >= MAX_JOBS:
                return None
            job_id = secrets.token_hex(16)
            self._jobs[job_id] = Job()
        self._queue.put((job_id, pdf))
        return job_id

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            self._expire()
            return self._jobs.get(job_id)

    def _expire(self) -> None:
        now = time.monotonic()
        for job_id in [
            i for i, j in self._jobs.items() if now - j.created > JOB_LIFETIME_SECONDS
        ]:
            del self._jobs[job_id]

    def _work(self) -> None:
        while True:
            job_id, pdf = self._queue.get()
            job = self.get(job_id)
            if job is None:
                continue
            job.status = "running"

            def progress(done: int, total: int, job: Job = job) -> None:
                job.pages_done, job.pages_total = done, total

            try:
                job.result = self._convert(pdf, on_progress=progress)
                job.warnings = bar_warnings(job.result)
                job.status = "done"
            except PdfError as error:
                job.error, job.status = str(error), "error"
            except Exception:
                LOG.exception(
                    "conversion failed"
                )  # the log has the details, the user does not
                job.error, job.status = "The score could not be read.", "error"


def make_server(
    host: str,
    port: int,
    jobs: Jobs,
    origins: tuple[str, ...] = DEFAULT_ORIGINS,
    max_bytes: int = MAX_BYTES,
) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        server_version = "Modulens"
        sys_version = ""

        def log_message(self, format: str, *args: object) -> None:
            pass  # no request logging: URLs contain job ids

        def _send(
            self, status: int, body: bytes = b"", content_type: str = "application/json"
        ) -> None:
            self.send_response(status)
            origin = self.headers.get("Origin")
            if origin in origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, data: dict) -> None:
            self._send(status, json.dumps(data).encode())

        def do_OPTIONS(self) -> None:
            origin = self.headers.get("Origin")
            if origin not in origins:
                return self._send(HTTPStatus.FORBIDDEN)
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_POST(self) -> None:
            if self.path != "/jobs":
                return self._json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            try:
                length = int(self.headers.get("Content-Length", ""))
            except ValueError:
                return self._json(
                    HTTPStatus.LENGTH_REQUIRED,
                    {"error": "Send the PDF as the request body."},
                )
            if length <= 0:
                return self._json(
                    HTTPStatus.BAD_REQUEST, {"error": "The file is empty."}
                )
            if length > max_bytes:
                return self._json(
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                    {
                        "error": f"The file is larger than {max_bytes // (1024 * 1024)} MB."
                    },
                )
            data = self.rfile.read(length)
            if b"%PDF-" not in data[:1024]:
                return self._json(
                    HTTPStatus.BAD_REQUEST, {"error": "The file is not a PDF."}
                )
            job_id = jobs.submit(data)
            if job_id is None:
                return self._json(
                    HTTPStatus.SERVICE_UNAVAILABLE,
                    {"error": "Busy. Try again in a few minutes."},
                )
            self._json(HTTPStatus.ACCEPTED, {"id": job_id})

        def do_GET(self) -> None:
            match = JOB_PATH.match(self.path)
            job = jobs.get(match.group(1)) if match else None
            if not match or job is None:
                return self._json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            if not match.group(2):
                body: dict = {"status": job.status}
                if job.pages_total:
                    body["page"], body["pages"] = job.pages_done, job.pages_total
                if job.warnings:
                    body["warnings"] = job.warnings
                if job.error:
                    body["error"] = job.error
                return self._json(HTTPStatus.OK, body)
            if job.status != "done":
                return self._json(HTTPStatus.CONFLICT, {"error": "Not ready."})
            self._send(
                HTTPStatus.OK, job.result, "application/vnd.recordare.musicxml+xml"
            )

    return ThreadingHTTPServer((host, port), Handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--origin", action="append", help="allowed web app origin (repeatable)"
    )
    args = parser.parse_args()
    logging.basicConfig(
        level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s %(message)s"
    )
    origins = tuple(args.origin) if args.origin else DEFAULT_ORIGINS
    server = make_server(args.host, args.port, Jobs(), origins)
    print(
        f"Listening on http://{args.host}:{args.port}  (allowed origins: {', '.join(origins)})"
    )
    server.serve_forever()


if __name__ == "__main__":
    main()

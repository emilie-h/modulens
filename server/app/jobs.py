"""Background conversion jobs, shared by the local server (api.py) and the production one.

Recognition takes 20 seconds a page or much more, and the recogniser needs about 1.7 GB, so
jobs run one at a time on a single background thread. Jobs live in memory and expire once
finished, so this suits one server process. Several replicas would need a shared queue and store.
"""

from __future__ import annotations

import logging
import queue
import secrets
import threading
import time
from collections.abc import Callable

from app.pdf import PdfError, bar_warnings, pdf_to_musicxml

LOG = logging.getLogger("modulens")
JOB_LIFETIME_SECONDS = 15 * 60
MAX_JOBS = 20


class Job:
    def __init__(self) -> None:
        self.status = "queued"
        self.pages_done = 0
        self.pages_total = 0
        self.error = ""
        self.warnings: list[str] = []
        self.result = b""
        self.finished: float | None = None


class Jobs:
    """Holds the jobs and runs them one at a time on a background thread."""

    def __init__(
        self,
        convert: Callable[..., bytes] = pdf_to_musicxml,
        max_jobs: int = MAX_JOBS,
        lifetime: float = JOB_LIFETIME_SECONDS,
    ) -> None:
        self._convert = convert
        self._max_jobs = max_jobs
        self._lifetime = lifetime
        self._jobs: dict[str, Job] = {}
        self._queue: queue.Queue[tuple[str, bytes]] = queue.Queue()
        self._lock = threading.Lock()
        threading.Thread(target=self._work, daemon=True).start()

    def submit(self, pdf: bytes) -> str | None:
        """Queue a PDF. Returns None when too many jobs are waiting."""
        with self._lock:
            self._expire()
            if len(self._jobs) >= self._max_jobs:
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
        # Only finished jobs expire: a long score can take longer than the lifetime.
        for job_id in [
            i
            for i, j in self._jobs.items()
            if j.finished is not None and now - j.finished > self._lifetime
        ]:
            del self._jobs[job_id]

    def _work(self) -> None:
        while True:
            job_id, pdf = self._queue.get()
            job = self.get(job_id)
            if job is None:
                continue
            job.status = "running"
            status = "error"

            def progress(done: int, total: int, job: Job = job) -> None:
                job.pages_done, job.pages_total = done, total

            try:
                job.result = self._convert(pdf, on_progress=progress)
                job.warnings = bar_warnings(job.result)
                status = "done"
            except PdfError as error:
                job.error = str(error)
            except Exception:
                LOG.exception(
                    "conversion failed"
                )  # the log has the details, the user does not
                job.error = "The score could not be read."
            # The time is set first, so a job never looks finished without one.
            job.finished = time.monotonic()
            job.status = status

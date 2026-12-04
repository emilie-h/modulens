"""The reading side of the AWS Lambda service: one uploaded PDF becomes MusicXML.

S3 tells a queue about each upload, and the queue starts this function, a limited number at a
time. The function reads the PDF, records its progress, stores the result and deletes the PDF.

Reading has a monthly time budget. The longest a reading can take is set aside before it starts
and the unused part given back after, so a function that is cut off counts in full.
"""

from __future__ import annotations

import json
import logging
import math
import re
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import unquote_plus

from app.cloud_store import (
    MONTH_SPENT,
    MONTHLY_SECONDS,
    WORKER_TIMEOUT_SECONDS,
    Store,
    month_of,
    monthly_seconds,
    result_key,
    upload_key,
)
from app.pdf import PdfError, bar_warnings, pdf_to_musicxml

LOG = logging.getLogger("modulens")
UPLOAD = re.compile(r"^uploads/([0-9a-f]{32})\.pdf$")
#: More would not fit in one item of the job table, and nobody reads that many.
MAX_WARNINGS = 200
#: The month's record is kept a while after the month, to look back at.
KEEP_SECONDS = 62 * 24 * 60 * 60


def convert_upload(
    store: Store,
    job_id: str,
    convert: Callable[..., bytes] = pdf_to_musicxml,
    clock: Callable[[], float] = time.time,
    monthly_limit: int = MONTHLY_SECONDS,
) -> None:
    started = clock()
    # A message can arrive twice, and an upload form can be used twice: read only once.
    if not store.start(job_id, int(started)):
        return

    month = month_of(started)
    expires = int(started) + KEEP_SECONDS
    if not store.reserve(month, WORKER_TIMEOUT_SECONDS, monthly_limit, expires):
        store.update(job_id, state="error", error=MONTH_SPENT)
        store.delete(upload_key(job_id))
        return

    def progress(done: int, total: int) -> None:
        store.update(job_id, pages_done=done, pages_total=total)

    try:
        result = convert(store.read(upload_key(job_id)), on_progress=progress)
        store.write(result_key(job_id), result)
        store.update(job_id, state="done", warnings=bar_warnings(result)[:MAX_WARNINGS])
    except PdfError as error:
        store.update(job_id, state="error", error=str(error))
    except Exception:
        LOG.exception("conversion failed")  # the log has the details, the user does not
        store.update(job_id, state="error", error="The score could not be read.")
    finally:
        spent = min(math.ceil(clock() - started), WORKER_TIMEOUT_SECONDS)
        store.give_back(month, WORKER_TIMEOUT_SECONDS - spent)
        store.delete(upload_key(job_id))


def uploaded_jobs(event: dict) -> list[str]:
    """The jobs named by the S3 notifications inside a batch of queue messages."""
    jobs = []
    for message in event.get("Records", []):
        # S3 sends a test message without records when the notification is set up.
        for record in json.loads(message["body"]).get("Records", []):
            found = UPLOAD.match(unquote_plus(record["s3"]["object"]["key"]))
            if found:
                jobs.append(found[1])
    return jobs


_store: Store | None = None


def handler(event: dict, context: Any = None) -> None:
    global _store
    _store = _store or Store.from_env()
    for job_id in uploaded_jobs(event):
        convert_upload(_store, job_id, monthly_limit=monthly_seconds())

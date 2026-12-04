"""The reading side of the AWS Lambda service: one uploaded PDF becomes MusicXML.

S3 tells a queue about each upload, and the queue starts this function, a limited number at a
time. The function reads the PDF, records its progress, stores the result and deletes the PDF.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import unquote_plus

from app.cloud_store import Store, result_key, upload_key
from app.pdf import PdfError, bar_warnings, pdf_to_musicxml

LOG = logging.getLogger("modulens")
UPLOAD = re.compile(r"^uploads/([0-9a-f]{32})\.pdf$")
#: More would not fit in one item of the job table, and nobody reads that many.
MAX_WARNINGS = 200


def convert_upload(
    store: Store,
    job_id: str,
    convert: Callable[..., bytes] = pdf_to_musicxml,
    clock: Callable[[], float] = time.time,
) -> None:
    # A message can arrive twice, and an upload form can be used twice: read only once.
    if not store.start(job_id, int(clock())):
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
        convert_upload(_store, job_id)

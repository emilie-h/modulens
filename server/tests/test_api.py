import json
import threading
import time
import urllib.error
import urllib.request

import pytest

from app.api import Jobs, make_server
from app.pdf import PdfError

ORIGIN = "http://localhost:5173"


@pytest.fixture
def serve():
    servers = []

    def start(convert, max_bytes=1000):
        server = make_server("127.0.0.1", 0, Jobs(convert), (ORIGIN,), max_bytes)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return f"http://127.0.0.1:{server.server_address[1]}"

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def call(url, method="GET", data=None, headers=None):
    request = urllib.request.Request(
        url, data=data, method=method, headers=headers or {}
    )
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def wait_for(base, job_id, status):
    for _ in range(100):
        _, _, body = call(f"{base}/jobs/{job_id}")
        if json.loads(body)["status"] == status:
            return json.loads(body)
        time.sleep(0.02)
    raise AssertionError(f"job never reached {status}")


def test_converts_a_pdf_and_returns_the_musicxml(serve):
    base = serve(lambda pdf, on_progress: b"<score-partwise/>")
    status, _, body = call(f"{base}/jobs", "POST", b"%PDF-1.7 hello")
    assert status == 202
    job_id = json.loads(body)["id"]

    wait_for(base, job_id, "done")
    status, headers, body = call(f"{base}/jobs/{job_id}/result")
    assert status == 200
    assert body == b"<score-partwise/>"
    assert headers["Cache-Control"] == "no-store"


def test_the_result_is_not_available_before_the_job_is_done(serve):
    release = threading.Event()

    def slow(pdf, on_progress):
        release.wait(5)
        return b"<x/>"

    base = serve(slow)
    job_id = json.loads(call(f"{base}/jobs", "POST", b"%PDF-1")[2])["id"]
    assert call(f"{base}/jobs/{job_id}/result")[0] == 409
    release.set()
    wait_for(base, job_id, "done")


def test_reports_a_readable_error_for_a_bad_score(serve):
    def fail(pdf, on_progress):
        raise PdfError("The PDF has no pages.")

    base = serve(fail)
    job_id = json.loads(call(f"{base}/jobs", "POST", b"%PDF-1")[2])["id"]
    assert wait_for(base, job_id, "error")["error"] == "The PDF has no pages."


def test_hides_internal_errors(serve):
    def crash(pdf, on_progress):
        raise RuntimeError("secret path C:\\private\\file")

    base = serve(crash)
    job_id = json.loads(call(f"{base}/jobs", "POST", b"%PDF-1")[2])["id"]
    result = wait_for(base, job_id, "error")
    assert "secret" not in json.dumps(result)


@pytest.mark.parametrize(
    "data, status",
    [(b"", 400), (b"not a pdf at all", 400), (b"%PDF-" + b"x" * 2000, 413)],
)
def test_rejects_bad_uploads(serve, data, status):
    base = serve(lambda pdf, on_progress: b"")
    assert call(f"{base}/jobs", "POST", data)[0] == status


def test_unknown_and_malformed_ids_are_not_found(serve):
    base = serve(lambda pdf, on_progress: b"")
    assert call(f"{base}/jobs/{'0' * 32}")[0] == 404
    assert call(f"{base}/jobs/../etc/passwd")[0] == 404
    assert call(f"{base}/other", "POST", b"%PDF-")[0] == 404


def test_only_the_allowed_web_origin_gets_cors_headers(serve):
    base = serve(lambda pdf, on_progress: b"")
    _, headers, _ = call(f"{base}/jobs/{'0' * 32}", headers={"Origin": ORIGIN})
    assert headers["Access-Control-Allow-Origin"] == ORIGIN
    _, headers, _ = call(
        f"{base}/jobs/{'0' * 32}", headers={"Origin": "https://evil.example"}
    )
    assert "Access-Control-Allow-Origin" not in headers
    status, headers, _ = call(f"{base}/jobs", "OPTIONS", headers={"Origin": ORIGIN})
    assert status == 204
    assert (
        call(f"{base}/jobs", "OPTIONS", headers={"Origin": "https://evil.example"})[0]
        == 403
    )


def test_reports_progress_while_reading_pages(serve):
    release = threading.Event()

    def convert(pdf, on_progress):
        on_progress(2, 6)
        release.wait(5)
        return b"<x/>"

    base = serve(convert)
    job_id = json.loads(call(f"{base}/jobs", "POST", b"%PDF-1")[2])["id"]
    for _ in range(100):
        status = json.loads(call(f"{base}/jobs/{job_id}")[2])
        if status.get("page") == 2:
            break
        time.sleep(0.02)
    assert (status["page"], status["pages"]) == (2, 6)
    release.set()


def test_a_job_expires_after_it_finishes_not_while_it_runs():
    release = threading.Event()

    def slow(pdf, on_progress):
        release.wait(5)
        return b"<x/>"

    jobs = Jobs(slow, lifetime=0.05)
    job_id = jobs.submit(b"%PDF-1")
    time.sleep(0.2)  # longer than the lifetime
    job = jobs.get(job_id)
    assert job is not None
    release.set()
    for _ in range(200):
        if job.finished is not None:
            break
        time.sleep(0.01)
    time.sleep(0.2)
    assert jobs.get(job_id) is None

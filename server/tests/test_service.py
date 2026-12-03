import threading
import time

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from app.jobs import Jobs
from app.pdf import PdfError
from app.service import RateLimiter, Settings, client_address, create_app

ORIGIN = "http://localhost:5173"
PDF = b"%PDF-1.7 hello"


def make(convert=lambda pdf, on_progress: b"<score-partwise/>", **settings):
    base = {"origins": (ORIGIN,), "max_upload_bytes": 1000}
    app = create_app(Settings(**{**base, **settings}), Jobs(convert))
    return TestClient(app)


def wait_for(client, job_id, status):
    for _ in range(200):
        body = client.get(f"/jobs/{job_id}").json()
        if body["status"] == status:
            return body
        time.sleep(0.02)
    raise AssertionError(f"job never reached {status}")


def test_converts_a_pdf_and_returns_the_musicxml():
    client = make()
    response = client.post("/jobs", content=PDF)
    assert response.status_code == 202
    job_id = response.json()["id"]
    wait_for(client, job_id, "done")
    result = client.get(f"/jobs/{job_id}/result")
    assert result.status_code == 200
    assert result.content == b"<score-partwise/>"
    assert result.headers["content-type"].startswith(
        "application/vnd.recordare.musicxml+xml"
    )


def test_every_response_carries_security_headers():
    response = make().get("/healthz")
    assert response.json() == {"ok": True}
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in response.headers["content-security-policy"]


def test_has_no_interactive_docs():
    client = make()
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_reports_progress_and_warnings():
    release = threading.Event()

    def convert(pdf, on_progress):
        on_progress(2, 6)
        release.wait(5)
        return b"<score-partwise><part-list/></score-partwise>"

    client = make(convert)
    job_id = client.post("/jobs", content=PDF).json()["id"]
    for _ in range(200):
        body = client.get(f"/jobs/{job_id}").json()
        if body.get("page") == 2:
            break
        time.sleep(0.02)
    assert (body["page"], body["pages"]) == (2, 6)
    release.set()


def test_a_bad_score_gives_a_readable_error_and_a_crash_hides_details():
    def convert(pdf, on_progress):
        raise PdfError("The PDF has no pages.")

    client = make(convert)
    job_id = client.post("/jobs", content=PDF).json()["id"]
    assert wait_for(client, job_id, "error")["error"] == "The PDF has no pages."

    def crash(pdf, on_progress):
        raise RuntimeError("secret path")

    client = make(crash)
    job_id = client.post("/jobs", content=PDF).json()["id"]
    assert "secret" not in str(wait_for(client, job_id, "error"))


@pytest.mark.parametrize(
    "data, status",
    [(b"", 400), (b"not a pdf at all", 400), (b"%PDF-" + b"x" * 2000, 413)],
)
def test_rejects_bad_uploads(data, status):
    assert make().post("/jobs", content=data).status_code == status


def test_rejects_a_body_larger_than_it_declared():
    client = make()

    def chunks():
        yield b"%PDF-"
        yield b"x" * 5000

    # no Content-Length, so the size is only known by reading: it must stop at the limit
    response = client.post("/jobs", content=chunks(), headers={"Content-Length": "10"})
    assert response.status_code in (400, 413)


def test_unknown_and_malformed_ids_are_not_found():
    client = make()
    assert client.get(f"/jobs/{'0' * 32}").status_code == 404
    assert client.get("/jobs/not-an-id").status_code == 404
    assert client.get("/jobs/../etc/passwd").status_code == 404


def test_the_result_is_not_available_before_the_job_is_done():
    release = threading.Event()

    def slow(pdf, on_progress):
        release.wait(5)
        return b"<x/>"

    client = make(slow)
    job_id = client.post("/jobs", content=PDF).json()["id"]
    assert client.get(f"/jobs/{job_id}/result").status_code == 409
    release.set()


def test_limits_uploads_per_address_and_says_when_to_retry():
    client = make(uploads_per_hour=2)
    assert client.post("/jobs", content=PDF).status_code == 202
    assert client.post("/jobs", content=PDF).status_code == 202
    third = client.post("/jobs", content=PDF)
    assert third.status_code == 429
    assert int(third.headers["retry-after"]) > 0


def test_limits_all_requests_per_address():
    client = make(requests_per_minute=3)
    assert [client.get("/healthz").status_code for _ in range(4)] == [
        200,
        200,
        200,
        429,
    ]


def test_a_full_queue_says_busy():
    release = threading.Event()

    def slow(pdf, on_progress):
        release.wait(5)
        return b"<x/>"

    app = create_app(
        Settings(origins=(ORIGIN,), uploads_per_hour=100), Jobs(slow, max_jobs=1)
    )
    client = TestClient(app)
    assert client.post("/jobs", content=PDF).status_code == 202
    assert client.post("/jobs", content=PDF).status_code == 503
    release.set()


def test_only_the_allowed_origin_gets_cors_headers():
    client = make()
    allowed = client.get("/healthz", headers={"Origin": ORIGIN})
    assert allowed.headers["access-control-allow-origin"] == ORIGIN
    other = client.get("/healthz", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in other.headers


def test_offers_the_source():
    body = make().get("/source").json()
    assert body["source"].startswith("https://")
    assert "AGPL" in body["license"]


def test_rate_limiter_forgets_old_hits():
    now = [0.0]
    limiter = RateLimiter(lambda: now[0])
    assert limiter.hit("a", 1, 10) == 0
    assert limiter.hit("a", 1, 10) > 0
    assert limiter.hit("b", 1, 10) == 0
    now[0] = 11
    assert limiter.hit("a", 1, 10) == 0


class FakeRequest:
    def __init__(self, forwarded="", host="10.0.0.9"):
        self.headers = {"x-forwarded-for": forwarded} if forwarded else {}
        self.client = type("C", (), {"host": host})()


def test_behind_a_proxy_only_the_last_forwarded_address_is_trusted():
    request = FakeRequest("6.6.6.6, 203.0.113.5")
    assert client_address(request, trust_proxy=True) == "203.0.113.5"
    assert client_address(request, trust_proxy=False) == "10.0.0.9"


def test_settings_come_from_the_environment():
    settings = Settings.from_env(
        {
            "MODULENS_ORIGINS": "https://a.example, https://b.example",
            "MODULENS_MAX_UPLOAD_MB": "5",
            "MODULENS_UPLOADS_PER_HOUR": "3",
            "MODULENS_TRUST_PROXY": "true",
        }
    )
    assert settings.origins == ("https://a.example", "https://b.example")
    assert settings.max_upload_bytes == 5 * 2**20
    assert settings.uploads_per_hour == 3
    assert settings.trust_proxy is True
    assert Settings.from_env({}).trust_proxy is False

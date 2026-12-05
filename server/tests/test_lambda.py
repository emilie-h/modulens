"""The AWS Lambda version of the service, with the table and bucket kept in memory."""

import json
from urllib.parse import parse_qs

import pytest

from app.cloud_store import Store, month_of, result_key, upload_key
from app.lambda_api import Api, Settings
from app.lambda_switch import switch_off
from app.lambda_worker import convert_upload, handler, uploaded_jobs
from app.pdf import PdfError
from app.turnstile import CheckUnavailable, Turnstile

XML = b"<score-partwise><part id='P1'/></score-partwise>"


class MemoryStore(Store):
    def __init__(self):
        self.jobs, self.files, self.counts, self.seconds = {}, {}, {}, {}

    def used(self, month):
        return self.seconds.get(month, 0)

    def reserve(self, month, seconds, limit, expires):
        if self.used(month) + seconds > limit:
            return False
        self.seconds[month] = self.used(month) + seconds
        return True

    def give_back(self, month, seconds):
        self.seconds[month] -= seconds

    def count(self, key, limit, expires):
        if self.counts.get(key, 0) >= limit:
            return False
        self.counts[key] = self.counts.get(key, 0) + 1
        return True

    def create(self, job_id, now):
        self.jobs[job_id] = {"state": "queued"}

    def get(self, job_id):
        return self.jobs.get(job_id)

    def start(self, job_id, now):
        job = self.jobs.get(job_id)
        if not job or job["state"] != "queued":
            return False
        job.update(state="running", started=now)
        return True

    def update(self, job_id, **values):
        self.jobs[job_id].update(values)

    def upload_form(self, job_id, seconds):
        return {"url": "https://bucket.example/", "fields": {"key": upload_key(job_id)}}

    def read(self, key):
        return self.files[key]

    def write(self, key, data):
        self.files[key] = data

    def delete(self, key):
        self.files.pop(key, None)


def call(api, method, path, body=None, address="192.0.2.1"):
    event = {
        "requestContext": {"http": {"method": method, "sourceIp": address}},
        "rawPath": path,
        "body": body if body is None else json.dumps(body),
    }
    answer = api.handle(event)
    text = answer["body"]
    is_json = answer["headers"]["Content-Type"] == "application/json"
    return answer["statusCode"], json.loads(text) if is_json else text


def service(now=1_000_000, robot_check=None, **settings):
    store, clock = MemoryStore(), [now]
    settings = {"public": True, **settings}
    api = Api(store, Settings(**settings), lambda: clock[0], robot_check)
    return store, api, clock


def upload(store, api, pdf=b"%PDF-1.7"):
    status, body = call(api, "POST", "/jobs", {"size": len(pdf)})
    assert status == 202
    store.write(body["upload"]["fields"]["key"], pdf)
    return body["id"]


def test_a_score_goes_from_upload_to_result():
    store, api, _ = service()
    job = upload(store, api)
    assert call(api, "GET", f"/jobs/{job}") == (200, {"status": "queued"})
    assert call(api, "GET", f"/jobs/{job}/result")[0] == 409
    seen = []

    def convert(data, on_progress):
        on_progress(1, 2)
        seen.append(call(api, "GET", f"/jobs/{job}")[1])
        return XML

    convert_upload(store, job, convert, lambda: 1_000_000)

    assert seen == [{"status": "running", "page": 1, "pages": 2}]
    assert call(api, "GET", f"/jobs/{job}")[1]["status"] == "done"
    assert call(api, "GET", f"/jobs/{job}/result") == (200, XML.decode())
    assert upload_key(job) not in store.files  # the PDF is not kept
    assert result_key(job) in store.files


def test_a_job_is_read_only_once():
    store, api, _ = service()
    job = upload(store, api)
    calls = []

    def convert(data, on_progress):
        calls.append(data)
        return XML

    convert_upload(store, job, convert)
    convert_upload(store, job, convert)
    convert_upload(store, "0" * 32, convert)  # never asked for
    assert len(calls) == 1


def test_failures_are_reported_without_details():
    store, api, _ = service()
    for error, message in [
        (PdfError("The file is not a PDF."), "The file is not a PDF."),
        (RuntimeError("/var/task secret detail"), "The score could not be read."),
    ]:
        job = upload(store, api)

        def convert(data, on_progress, error=error):
            raise error

        convert_upload(store, job, convert)
        assert call(api, "GET", f"/jobs/{job}")[1] == {
            "status": "error",
            "error": message,
        }
        assert upload_key(job) not in store.files


def test_a_job_cut_off_by_the_time_limit_ends():
    store, api, clock = service()
    job = upload(store, api)
    store.start(job, clock[0])
    clock[0] += 900
    assert call(api, "GET", f"/jobs/{job}")[1]["status"] == "running"
    clock[0] += 60
    assert call(api, "GET", f"/jobs/{job}")[1]["status"] == "error"


def test_uploads_are_limited_by_size_address_and_day():
    store, api, clock = service(uploads_per_hour=2, uploads_per_day=3)
    assert call(api, "POST", "/jobs", {"size": 21 * 2**20})[0] == 413
    for bad in [None, {}, {"size": "9"}, {"size": 0}, [1]]:
        assert call(api, "POST", "/jobs", bad)[0] == 400
    ok = {"size": 100}
    assert [call(api, "POST", "/jobs", ok)[0] for _ in range(3)] == [202, 202, 429]
    other = "198.51.100.7"
    assert [call(api, "POST", "/jobs", ok, other)[0] for _ in range(2)] == [202, 503]
    clock[0] += 86400
    assert call(api, "POST", "/jobs", ok)[0] == 202
    assert not any("192.0.2.1" in key for key in store.counts)


def test_a_private_deployment_answers_only_with_the_key():
    _, api, _ = service(public=False, access_key="k3y")
    for path in ["/healthz", "/wrong/healthz", "/k3y2/healthz", "/"]:
        assert call(api, "GET", path)[0] == 404
    assert call(api, "GET", "/k3y/healthz") == (200, {"ok": True})
    assert call(api, "POST", "/k3y/jobs", {"size": 1})[0] == 202


def test_nobody_gets_in_when_the_key_is_missing(monkeypatch):
    _, api, _ = service(public=False)
    for path in ["/healthz", "//healthz", "/"]:
        assert call(api, "GET", path)[0] == 404
    monkeypatch.delenv("PUBLIC", raising=False)
    monkeypatch.delenv("ACCESS_KEY", raising=False)
    assert Settings.from_env().public is False
    monkeypatch.setenv("PUBLIC", "true")
    assert Settings.from_env().public is True


def test_reading_time_is_limited_each_month():
    store, api, clock = service(monthly_seconds=1000)
    first, second = upload(store, api), upload(store, api)
    month = month_of(clock[0])
    held = []

    def convert(data, on_progress):
        held.append(store.used(month))
        clock[0] += 150
        return XML

    convert_upload(store, first, convert, lambda: clock[0], monthly_limit=1000)
    assert held == [900]  # the longest it could take is set aside meanwhile
    assert store.used(month) == 150  # and only what it took is counted

    convert_upload(store, second, convert, lambda: clock[0], monthly_limit=1000)
    assert len(held) == 1  # no room left: not read
    status = call(api, "GET", f"/jobs/{second}")[1]
    assert status["status"] == "error" and "month" in status["error"]
    assert upload_key(second) not in store.files
    assert call(api, "POST", "/jobs", {"size": 9})[0] == 503

    clock[0] += 40 * 86400  # the next month starts again
    assert call(api, "POST", "/jobs", {"size": 9})[0] == 202


def test_a_failed_reading_counts_the_time_it_took():
    store, api, clock = service()
    job = upload(store, api)

    def convert(data, on_progress):
        clock[0] += 20.5
        raise RuntimeError("broke")

    convert_upload(store, job, convert, lambda: clock[0])
    assert store.used(month_of(clock[0])) == 21


def test_the_flood_switch_allows_no_copies():
    asked = []

    class Client:
        def put_function_concurrency(self, **values):
            asked.append(values)

    switch_off(Client(), "modulens-pdf-api")
    assert asked == [
        {"FunctionName": "modulens-pdf-api", "ReservedConcurrentExecutions": 0}
    ]


def test_unknown_requests_are_refused():
    _, api, _ = service()
    for method, path in [
        ("GET", "/jobs/../secret"),
        ("GET", "/jobs/" + "0" * 32),
        ("DELETE", "/jobs"),
        ("GET", "/results/x"),
    ]:
        assert call(api, method, path)[0] == 404


def test_queue_messages_name_the_uploaded_jobs():
    notice = {"Records": [{"s3": {"object": {"key": f"uploads/{'a' * 32}.pdf"}}}]}
    other = {"Records": [{"s3": {"object": {"key": "results/x.musicxml"}}}]}
    messages = [{"body": json.dumps(m)} for m in (notice, other, {"Event": "test"})]
    assert uploaded_jobs({"Records": messages}) == ["a" * 32]
    assert callable(handler)


def test_an_upload_needs_a_passed_robot_check():
    def check(token):
        if token == "down":
            raise CheckUnavailable
        return token == "person"

    store, api, _ = service(robot_check=check, uploads_per_day=1)
    for body in ({"size": 9}, {"size": 9, "token": "robot"}):
        assert call(api, "POST", "/jobs", body)[0] == 403
    assert call(api, "POST", "/jobs", {"size": 9, "token": "down"})[0] == 503
    # Robots turned away took nothing from the day's uploads.
    assert not store.counts and not store.jobs
    assert call(api, "POST", "/jobs", {"size": 9, "token": "person"})[0] == 202


def turnstile(answer, secret="s3cret"):
    sent = []

    def post(url, data):
        sent.append(parse_qs(data.decode()))
        if isinstance(answer, Exception):
            raise answer
        return json.dumps(answer).encode()

    return Turnstile(lambda: secret, frozenset({"site.example"}), post), sent


def test_turnstile_accepts_a_token_won_on_our_page_only():
    ours = {"success": True, "hostname": "site.example", "action": "pdf-upload"}
    check, sent = turnstile(ours)
    assert check("token") is True
    assert sent == [{"secret": ["s3cret"], "response": ["token"]}]
    for wrong in (
        {"success": False, "error-codes": ["invalid-input-response"]},
        {**ours, "hostname": "evil.example"},
        {**ours, "action": "login"},
    ):
        assert turnstile(wrong)[0]("token") is False


def test_turnstile_asks_nothing_for_a_missing_or_oversized_token():
    check, sent = turnstile({"success": True})
    for token in (None, "", 7, "x" * 2049):
        assert check(token) is False
    assert not sent


def test_turnstile_says_when_it_cannot_check():
    for answer in (
        OSError("no network"),
        {"unexpected": True},
        {"success": False, "error-codes": ["invalid-input-secret"]},
    ):
        with pytest.raises(CheckUnavailable):
            turnstile(answer)[0]("token")

# The PDF recognition service. Build from this folder:
#   docker build -t modulens-server server
#   docker run --rm -p 8000:8000 --memory 3g modulens-server
# For AWS Lambda (infra/pdf-lambda): docker build --target lambda server
FROM python:3.12-slim-bookworm AS recogniser

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# libgomp is used by onnxruntime
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt

# Fetch the models now, so that nothing is downloaded while the service runs.
RUN homr --init && python -c "from rapidocr import RapidOCR; RapidOCR()"

COPY app ./app

# Only /tmp is for writing.
ENV HOME=/tmp TMPDIR=/tmp

# On AWS Lambda, which brings its own unprivileged user and a read-only file system.
FROM recogniser AS lambda
COPY requirements-lambda.txt .
RUN pip install -r requirements-lambda.txt
ENTRYPOINT ["python", "-m", "awslambdaric"]
CMD ["app.lambda_worker.handler"]

# The web service. It is last, so that a plain build makes this one.
FROM recogniser AS service

# Run as a user with no login and no home.
RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin modulens
USER modulens

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3)"

# One worker: jobs are kept in memory and the recogniser needs about 1.7 GB.
CMD ["uvicorn", "app.service:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-server-header"]

FROM python:3.13.11-slim-bookworm@sha256:20080e807bfc404f8450b185cf0fc95d553462673598549613735f70a5b4d5d0
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TMPDIR=/scratch
# Tesseract reads scanned pages (OCR), inside this container. Other languages:
# --build-arg OCR_LANGUAGES="nld eng deu fra" (Debian packages tesseract-ocr-<code>).
ARG OCR_LANGUAGES="nld eng"
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr $(for code in $OCR_LANGUAGES; do echo "tesseract-ocr-$code"; done) \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
# Deduce builds its Dutch name and street lists once; do that at build time so
# the container can run with a read-only file system and starts in seconds.
RUN python -c "from deduce import Deduce; Deduce()"
COPY app.py convert.py detect.py ocr.py pdfwork.py ./
USER 10001:10001
CMD ["uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--timeout-keep-alive", "5", "--limit-concurrency", "16", "--backlog", "16"]

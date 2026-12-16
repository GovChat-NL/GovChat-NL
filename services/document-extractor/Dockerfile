FROM python:3.14.0-slim-bookworm@sha256:9bbb8720ae0a24a6ca8dd678bfdf57818fe70caf54c52a53ec01d8db43405056
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TMPDIR=/scratch
WORKDIR /app
COPY --chmod=0444 requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
COPY --chmod=0444 app.py preflight.py spreadsheet.py routes.json native-text.json validation-errors.json ./
USER 10001:10001
CMD ["uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--timeout-keep-alive", "5", "--limit-concurrency", "8", "--backlog", "8"]

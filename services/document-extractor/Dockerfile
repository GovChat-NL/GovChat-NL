FROM python:3.14.11-slim-bookworm@sha256:b295aff0442bf828c71e01c8e6f4eab2076635fd84acc31099132efda6baffb7
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TMPDIR=/scratch
WORKDIR /app
COPY --chmod=0444 requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
COPY --chmod=0444 app.py preflight.py spreadsheet.py textlayer.py figures.py routes.json native-text.json validation-errors.json ./
USER 10001:10001
CMD ["uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--timeout-keep-alive", "5", "--limit-concurrency", "8", "--backlog", "8"]

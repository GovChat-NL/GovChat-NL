FROM python:3.14.11-slim@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e
WORKDIR /app
COPY --chmod=0444 openbesluitvorming-ingest/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home ingest && mkdir /state && chown ingest:ingest /state
COPY --chmod=0444 openbesluitvorming-ingest/worker.py .
COPY --chmod=0444 openbesluitvorming-ingest/observation.py .
COPY --chmod=0444 openbesluitvorming-ingest/pdf_pages.py .
COPY --chmod=0444 openbesluitvorming-ingest/preview_links.py .
COPY --chmod=0444 openbesluitvorming-statistics/metadata.py openbesluitvorming-statistics/state.py openbesluitvorming-statistics/catalog.py ./
USER ingest
ENTRYPOINT ["python", "/app/worker.py"]
CMD ["status"]

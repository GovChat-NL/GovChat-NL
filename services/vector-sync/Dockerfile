FROM python:3.14.11-slim@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
# Alleen de standaardbibliotheek: geen extra afhankelijkheden.
COPY --chmod=0444 vector_sync.py ./
RUN mkdir /data /work /obv-state && chown 10001:10001 /data /work /obv-state
USER 10001:10001
EXPOSE 8093
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8093/healthz', timeout=3)"
ENTRYPOINT ["python", "/app/vector_sync.py"]
CMD ["serve"]

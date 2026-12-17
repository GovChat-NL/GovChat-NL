FROM python:3.14.11-slim@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
# Alleen de standaardbibliotheek: geen extra afhankelijkheden.
COPY --chmod=0444 wetten_index.py ./
RUN mkdir /state && chown 10001:10001 /state
USER 10001:10001
ENTRYPOINT ["python", "/app/wetten_index.py"]
CMD ["loop"]

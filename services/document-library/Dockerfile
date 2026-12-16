FROM python:3.14.11-slim@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY document_library /app/document_library
RUN chmod -R a+rX /app/document_library \
    && useradd --uid 10001 --create-home library && mkdir /data && chown library:library /data
USER 10001:10001
CMD ["python", "-m", "document_library"]

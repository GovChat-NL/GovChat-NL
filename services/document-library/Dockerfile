FROM python:3.14.11-slim@sha256:6d1ef73b35eb9aa9e2e268517bc82e2e8ec7a74dbac397b46c70b020331084d0
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY document_library /app/document_library
RUN chmod -R a+rX /app/document_library \
    && useradd --uid 10001 --create-home library && mkdir /data && chown library:library /data
USER 10001:10001
CMD ["python", "-m", "document_library"]

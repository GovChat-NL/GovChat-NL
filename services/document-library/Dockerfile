FROM python:3.14.4-slim@sha256:2ca02f32b4d9d893863367ce07ec1972819f476dd38d8612f2a9cb6a41cbb727
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY document_library /app/document_library
RUN chmod -R a+rX /app/document_library \
    && useradd --uid 10001 --create-home library && mkdir /data && chown library:library /data
USER 10001:10001
CMD ["python", "-m", "document_library"]

FROM python:3.15.2-slim@sha256:08a4c22c92b79ec821a7ad49768480039ee5b7accac3955228e75366e30abc8e
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY document_library /app/document_library
RUN useradd --uid 10001 --create-home library && mkdir /data && chown library:library /data
USER 10001:10001
CMD ["python", "-m", "document_library"]

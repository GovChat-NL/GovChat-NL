FROM python:3.13.11-slim-bookworm@sha256:20080e807bfc404f8450b185cf0fc95d553462673598549613735f70a5b4d5d0
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TMPDIR=/scratch
# Tesseract reads scanned pages (OCR), inside this container. Other languages:
# --build-arg OCR_LANGUAGES="nld eng deu fra" (Debian packages tesseract-ocr-<code>).
ARG OCR_LANGUAGES="nld eng"
# DejaVu is the font in which an uploaded e-mail is set as a PDF.
# LibreOffice Writer turns Word documents into PDF, inside this container; the
# fonts keep the layout close to Word (Carlito for Calibri, Caladea for Cambria,
# Liberation for Arial and Times New Roman). Leave it out with
# --build-arg OFFICE_DOCUMENTS=false; the app then refuses Word documents.
# The package without screen parts (libreoffice-writer-nogui) is not enough: it
# makes no PDF of a document with comments in the margin.
ARG OFFICE_DOCUMENTS=true
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core tesseract-ocr $(for code in $OCR_LANGUAGES; do echo "tesseract-ocr-$code"; done) \
    && if [ "$OFFICE_DOCUMENTS" = "true" ]; then apt-get install -y --no-install-recommends libreoffice-writer fonts-liberation2 fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea; fi \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# --chmod: the files stay readable for user 10001, also when the checkout was made
# with a strict umask (files 600, owned by root).
COPY --chmod=0444 requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
# Deduce builds its Dutch name and street lists once; do that at build time so
# the container can run with a read-only file system and starts in seconds.
RUN python -c "from deduce import Deduce; Deduce()"
COPY --chmod=0444 app.py audit.py convert.py detect.py mail.py msg.py ocr.py office.py pdfwork.py ./
USER 10001:10001
CMD ["uvicorn", "app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--timeout-keep-alive", "5", "--limit-concurrency", "16", "--backlog", "16"]

FROM apache/tika:4.3.0-full@sha256:e1355a6497d8250d76e62ec7e71eb9e48f3c6a713b2130a5ca1dd85c61a30aff
# --chmod: the base image runs as user 35002; keep the files readable also when the
# checkout was made with a strict umask (files 600, owned by root).
# Standard tessdata_fast, immutable upstream revision; no runtime downloads.
COPY --chmod=0444 nld.traineddata /usr/share/tesseract-ocr/5/tessdata/nld.traineddata
RUN echo 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6  /usr/share/tesseract-ocr/5/tessdata/nld.traineddata' | sha256sum -c -
COPY --chmod=0444 tika-config.json /tika-config.json
# Upload-Tika: de documentextractor stuurt per verzoek grenzen en de OCR-strategie
# mee (/rmeta/config/text). Alleen intern bereikbaar; zie docs/tika-upload-processing.md.
CMD ["-c", "/tika-config.json", "--serverSetting", "allowPerRequestConfig=true"]

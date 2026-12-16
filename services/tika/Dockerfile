FROM apache/tika:3.4.0.0-full@sha256:33d96e4c936b4bc716e9ca310a2e8d93f609be55571e9f777ae247e85462306f
# --chmod: the base image runs as user 35002; keep the files readable also when the
# checkout was made with a strict umask (files 600, owned by root).
# Standard tessdata_fast, immutable upstream revision; no runtime downloads.
COPY --chmod=0444 nld.traineddata /usr/share/tesseract-ocr/5/tessdata/nld.traineddata
RUN echo 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6  /usr/share/tesseract-ocr/5/tessdata/nld.traineddata' | sha256sum -c -
COPY --chmod=0444 tika-config.xml /tika-config.xml
CMD ["-c", "/tika-config.xml"]

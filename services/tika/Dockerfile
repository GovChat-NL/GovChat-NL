FROM apache/tika:4.3.0-1-full@sha256:e1355a6497d8250d76e62ec7e71eb9e48f3c6a713b2130a5ca1dd85c61a30aff
# Standard tessdata_fast, immutable upstream revision; no runtime downloads.
COPY nld.traineddata /usr/share/tesseract-ocr/5/tessdata/nld.traineddata
RUN echo 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6  /usr/share/tesseract-ocr/5/tessdata/nld.traineddata' | sha256sum -c -
COPY tika-config.xml /tika-config.xml
CMD ["-c", "/tika-config.xml"]

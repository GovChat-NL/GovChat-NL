# Build context is ../tika: reuse the existing OCR assets/policy unchanged.
FROM apache/tika:3.4.0.0-full@sha256:33d96e4c936b4bc716e9ca310a2e8d93f609be55571e9f777ae247e85462306f AS baseline
COPY --chmod=0444 nld.traineddata /usr/share/tesseract-ocr/5/tessdata/nld.traineddata
RUN echo 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6  /usr/share/tesseract-ocr/5/tessdata/nld.traineddata' | sha256sum -c -
COPY --chmod=0444 tika-config.xml /tika-config.xml
CMD ["-c", "/tika-config.xml"]

FROM baseline AS decoder
USER 0:0
# Core 1.4.0 is already bundled in the digest-pinned Tika server JAR.
# The inherited launcher includes /tika-extras/* for both server and forked workers.
# Fixed public URL and SHA-256; no build args can override the artifact or checksum.
RUN mkdir -p /tika-extras \
    && wget --https-only --timeout=30 --tries=5 --waitretry=15 --retry-on-http-error=429,500,502,503,504 -O /tika-extras/jai-imageio-jpeg2000-1.4.0.jar \
       https://repo.maven.apache.org/maven2/com/github/jai-imageio/jai-imageio-jpeg2000/1.4.0/jai-imageio-jpeg2000-1.4.0.jar \
    && echo '07fb6e3a3040122b846c5e52520033175c3251e2ec8830df82f87cb21f388bb1  /tika-extras/jai-imageio-jpeg2000-1.4.0.jar' | sha256sum -c - \
    && chmod 0755 /tika-extras \
    && chmod 0644 /tika-extras/jai-imageio-jpeg2000-1.4.0.jar
USER 35002:35002

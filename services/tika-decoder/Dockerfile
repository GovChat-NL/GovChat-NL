# Build context is ../tika: reuse the existing OCR assets/policy unchanged.
FROM apache/tika:4.3.0-full@sha256:e1355a6497d8250d76e62ec7e71eb9e48f3c6a713b2130a5ca1dd85c61a30aff AS baseline
COPY --chmod=0444 nld.traineddata /usr/share/tesseract-ocr/5/tessdata/nld.traineddata
RUN echo 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6  /usr/share/tesseract-ocr/5/tessdata/nld.traineddata' | sha256sum -c -
COPY --chmod=0444 tika-config.json /tika-config.json
CMD ["-c", "/tika-config.json"]

FROM baseline AS decoder
USER 0:0
# Core 1.4.0 is already bundled in the digest-pinned Tika server.
# The inherited launcher includes /tika-extras/* for both server and forked workers.
# Fixed public URL and SHA-256; no build args can override the artifact or checksum.
# Maven Central answers CI runners with 429 now and then: try both official
# hostnames, with a longer pause between rounds. The checksum stays fixed.
RUN mkdir -p /tika-extras \
    && jar=/tika-extras/jai-imageio-jpeg2000-1.4.0.jar \
    && path=maven2/com/github/jai-imageio/jai-imageio-jpeg2000/1.4.0/jai-imageio-jpeg2000-1.4.0.jar \
    && for round in 1 2 3 4; do \
         for host in repo.maven.apache.org repo1.maven.org; do \
           wget --https-only --timeout=30 --tries=1 -O "$jar" "https://$host/$path" && break 2; \
         done; \
         sleep $((round * 20)); \
       done \
    && echo "07fb6e3a3040122b846c5e52520033175c3251e2ec8830df82f87cb21f388bb1  $jar" | sha256sum -c - \
    && chmod 0755 /tika-extras \
    && chmod 0644 "$jar"
USER 35002:35002

ARG INGEST_IMAGE=govchat-openbesluitvorming-ingest:local
FROM ${INGEST_IMAGE}
COPY --chown=10001:10001 openbesluitvorming-nightly/controller.py /app/nightly_controller.py
COPY --chown=10001:10001 openbesluitvorming-nightly/history.py /app/history.py
COPY --chown=10001:10001 openbesluitvorming-nightly/topdesk_journal.py /app/topdesk_journal.py
COPY --chown=10001:10001 openbesluitvorming-nightly/host_runtime.py /app/host_runtime.py
ENTRYPOINT ["python", "/app/nightly_controller.py"]
CMD []

FROM python:3.14.11-alpine@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193

COPY prune_logs.py /usr/local/bin/prune_logs.py

ENTRYPOINT ["python", "/usr/local/bin/prune_logs.py"]

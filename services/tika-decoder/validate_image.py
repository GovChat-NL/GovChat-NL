"""Compare disposable baseline/decoder containers using only synthetic stdin."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

from synthetic_pdf import MARKER, make_fixture
from test_decoder import DECODER_SHA256, assert_extraction

# HTTP is entirely within each network-disabled container's loopback interface.
# No request headers override the production OCR policy, worker or timeout settings.
PROBE = r'''
import hashlib, json, sys, time, urllib.request, urllib.error
from pathlib import Path
pdf = sys.stdin.buffer.read()
config_sha256 = hashlib.sha256(Path("/tika-config.json").read_bytes()).hexdigest()
jar = Path("/tika-extras/jai-imageio-jpeg2000-1.4.0.jar")
decoder_sha256 = hashlib.sha256(jar.read_bytes()).hexdigest() if jar.exists() else None
deadline = time.monotonic() + 90
while True:
    try:
        with urllib.request.urlopen("http://127.0.0.1:9998/version", timeout=2) as r:
            version = r.read().decode()
        break
    except (OSError, urllib.error.URLError):
        if time.monotonic() >= deadline:
            raise RuntimeError("Tika did not become ready within 90 seconds")
        time.sleep(1)
request = urllib.request.Request("http://127.0.0.1:9998/tika", data=pdf,
    method="PUT", headers={"Content-Type": "application/pdf", "Accept": "text/plain"})
try:
    response = urllib.request.urlopen(request, timeout=250)
except urllib.error.HTTPError as error:
    response = error
with response:
    print(json.dumps({"status": response.code,
        "text": response.read(1048576).decode("utf-8", errors="replace"), "version": version,
        "config_sha256": config_sha256, "decoder_sha256": decoder_sha256}))
'''


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], check=True, capture_output=True, **kwargs)


def probe(image, pdf):
    container = docker("run", "--detach", "--network", "none", "--memory", "1g",
                       "--cpus", "2", "--pids-limit", "256", image,
                       timeout=60).stdout.decode().strip()
    try:
        config = json.loads(docker("inspect", container, timeout=15).stdout)[0]
        host = config["HostConfig"]
        if config["Mounts"] or host["NetworkMode"] != "none" or host["PortBindings"]:
            raise AssertionError("Validation container is not isolated")
        if config["Config"]["User"] != "35002:35002":
            raise AssertionError("Unexpected runtime user")
        response = json.loads(docker("exec", "-i", container, "python3", "-c", PROBE,
                                     input=pdf, timeout=350).stdout)
        logs = docker("logs", container, timeout=15)
        response["logs"] = (logs.stdout + logs.stderr).decode(errors="replace")
        response["image_id"] = config["Image"]
        response["entrypoint"] = config["Config"]["Entrypoint"]
        response["cmd"] = config["Config"]["Cmd"]
        return response
    finally:
        docker("rm", "--force", container, timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--decoder", required=True)
    args = parser.parse_args()
    pdf = make_fixture()
    baseline = probe(args.baseline, pdf)
    decoder = probe(args.decoder, pdf)
    report = {"fixture_sha256": hashlib.sha256(pdf).hexdigest(), "fixture_bytes": len(pdf),
              "baseline": baseline, "decoder": decoder}
    print(json.dumps(report, indent=2))
    policy = Path(__file__).resolve().parent.parent / "tika" / "tika-config.json"
    config_sha256 = hashlib.sha256(policy.read_bytes()).hexdigest()
    if baseline["config_sha256"] != config_sha256 or decoder["config_sha256"] != config_sha256:
        raise AssertionError("Validation did not preserve the existing OCR policy")
    if decoder["decoder_sha256"] != DECODER_SHA256 or baseline["decoder_sha256"] is not None:
        raise AssertionError("Decoder artifact integrity/negative control mismatch")
    if baseline["entrypoint"] != decoder["entrypoint"] or baseline["cmd"] != decoder["cmd"]:
        raise AssertionError("Baseline and decoder launcher settings differ")
    assert_extraction(decoder["status"], decoder["text"])
    if MARKER in " ".join(baseline["text"].upper().split()):
        raise AssertionError("Negative control extracted the marker; decoder causality unproven")
    if not any(term in baseline["logs"].lower() for term in ("jpeg2000", "jpx", "j2k")):
        raise AssertionError("Negative control lacked a JPEG2000/JPX diagnostic")
    if any(term in decoder["logs"].lower() for term in
           ("missingimage", "no jpeg2000", "no jpx", "cannot read jpeg2000")):
        raise AssertionError("Decoder image still reports a missing decoder")
    print("PASS: image-only JPX PDF produced the OCR marker; baseline did not.")


if __name__ == "__main__":
    main()

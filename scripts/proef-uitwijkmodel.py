#!/usr/bin/env python3
"""Proef met de echte LiteLLM-proxy en een nagebootste storing (docs/uitwijkmodel.md).

Start een nepaanbieder op de eigen machine (model ``kapot`` geeft altijd een
limietfout, model ``reserve`` antwoordt) en de LiteLLM-proxy met de callback
uit litellm/govchat_uitwijkmodel.py. Controleert drie dingen:

1. Zonder instelling wijkt LiteLLM niet uit: de gebruiker krijgt de limietfout.
2. Met LITELLM_FALLBACKS komt het antwoord van het uitwijkmodel, en staat het
   uitwijken in de map voor de statuspagina.
3. Een keuze uit het beheerpaneel die het uitwijken uitzet, gaat voor op de
   omgeving, zonder herstart.

Nodig: LiteLLM in dezelfde versie als in docker-compose.yml, bijvoorbeeld
``python3 -m venv /tmp/litellm && /tmp/litellm/bin/pip install "litellm[proxy]==<versie>"``.
Gebruik: ``python3 scripts/proef-uitwijkmodel.py --litellm /tmp/litellm/bin/litellm``.
Er gaat niets naar buiten: alle verkeer blijft op 127.0.0.1.
"""

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KEY = "sk-proef-uitwijkmodel"


class Nepaanbieder(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        model = body.get("model")
        if model == "kapot":
            self.send_response(429)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":{"message":"limiet bereikt","type":"rate_limit_error"}}')
            return
        answer = {"id": "proef", "object": "chat.completion", "created": 1, "model": model,
                  "choices": [{"index": 0, "message": {"role": "assistant", "content": f"antwoord van {model}"}, "finish_reason": "stop"}],
                  "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}}
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(answer).encode())


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def ask(port):
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/chat/completions", method="POST",
        data=json.dumps({"model": "govchat-default", "messages": [{"role": "user", "content": "Verzonnen vraag"}]}).encode(),
        headers={"authorization": f"Bearer {KEY}", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None


def start_proxy(binary, workdir, port, env):
    log = open(workdir / f"proxy-{port}.log", "w")
    process = subprocess.Popen([binary, "--config", str(workdir / "config.yaml"), "--port", str(port)],
                               cwd=workdir, env={**os.environ, **env}, stdout=log, stderr=subprocess.STDOUT)
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health/liveliness", timeout=2)
            return process
        except OSError:
            if process.poll() is not None:
                break
            time.sleep(1)
    process.terminate()
    raise SystemExit(f"LiteLLM startte niet; zie {log.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--litellm", default=shutil.which("litellm"), help="pad naar het litellm-programma")
    args = parser.parse_args()
    if not args.litellm:
        raise SystemExit("LiteLLM niet gevonden; geef --litellm op (zie de uitleg bovenin dit script).")
    upstream = ThreadingHTTPServer(("127.0.0.1", free_port()), Nepaanbieder)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{upstream.server_address[1]}/v1"
    failures = []
    with tempfile.TemporaryDirectory() as temp:
        workdir = Path(temp)
        shutil.copy(ROOT / "litellm" / "govchat_uitwijkmodel.py", workdir)
        (workdir / "config.yaml").write_text(
            "model_list:\n"
            f"  - model_name: govchat-default\n    litellm_params: {{model: openai/kapot, api_base: '{base}', api_key: proef}}\n"
            f"  - model_name: govchat-uitwijk\n    litellm_params: {{model: openai/reserve, api_base: '{base}', api_key: proef}}\n"
            "litellm_settings:\n  callbacks: [\"govchat_uitwijkmodel.proxy_handler_instance\"]\n", encoding="utf-8")
        shared = workdir / "gedeeld"
        common = {"LITELLM_MASTER_KEY": KEY, "GOVCHAT_UITWIJKMODEL_DIR": str(shared)}

        def check(name, condition):
            print(("ok   " if condition else "FOUT ") + name)
            if not condition:
                failures.append(name)

        port = free_port()
        proxy = start_proxy(args.litellm, workdir, port, common)
        try:
            status, _ = ask(port)
            check("zonder instelling: geen uitwijkmodel, de gebruiker krijgt de limietfout (429)", status == 429)
            check("zonder instelling: niets vastgelegd", not (shared / "gebruik").exists())
        finally:
            proxy.terminate()
            proxy.wait()

        port = free_port()
        proxy = start_proxy(args.litellm, workdir, port, {**common, "LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk", "LITELLM_FALLBACK_RETRIES": "0"})
        try:
            status, body = ask(port)
            text = (body or {}).get("choices", [{}])[0].get("message", {}).get("content")
            check("met LITELLM_FALLBACKS: antwoord van het uitwijkmodel", status == 200 and text == "antwoord van reserve")
            time.sleep(2)
            events = [e for f in (shared / "gebruik").glob("gebruik-*.json") for e in json.loads(f.read_text())["events"]] if (shared / "gebruik").exists() else []
            check("met LITELLM_FALLBACKS: uitwijken vastgelegd voor de statuspagina",
                  [(e["van"], e["naar"]) for e in events] == [("govchat-default", "govchat-uitwijk")])
            (shared / "instellingen").mkdir(parents=True, exist_ok=True)
            (shared / "instellingen" / "uitwijkmodel.json").write_text(json.dumps({"version": 1, "overrides": {"fallbacks": {}}}))
            status, _ = ask(port)
            check("keuze uit het paneel (uit) gaat voor op de omgeving, zonder herstart", status == 429)
        finally:
            proxy.terminate()
            proxy.wait()
    upstream.shutdown()
    if failures:
        sys.exit(1)
    print("Alle controles geslaagd.")


if __name__ == "__main__":
    main()

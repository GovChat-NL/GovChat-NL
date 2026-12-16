"""Rooktest van een Tika-image zoals GovChat-NL het gebruikt.

Start het image zonder netwerk, stuurt verzonnen documenten en controleert dat
de aanroepen die de diensten doen tekst opleveren:

- /tika met Accept: text/plain (n8n, documentbibliotheek, OpenBesluitvorming);
  Tika 4 geeft hier Markdown;
- /rmeta/text met JSON-antwoord (paginagewijze PDF);
- OCR op een afbeelding en op een PDF zonder tekstlaag (Nederlands en Engels);
- met --per-request-config (de upload-Tika): /rmeta/config/text met grenzen en
  OCR_ONLY in een config-deel, zoals de documentextractor het stuurt. Zonder die
  optie moet het image zo'n verzoek juist weigeren (403).

De container krijgt alleen een poort op 127.0.0.1 van de runner; de verzoeken
komen van de runner zelf, zodat het image geen Python nodig heeft. Draait in
.github/workflows/images.yml.

    python3 tests/images/tika-rooktest.py IMAGE
    python3 tests/images/tika-rooktest.py --url http://127.0.0.1:9998   # een draaiende Tika
"""
import argparse
import io
import json
import subprocess
import sys
import zipfile

from PIL import Image, ImageDraw, ImageFont

MARKER = "ROOKTEST HAVENSTAD"

PROBE = r'''
import json, os, sys, time, urllib.error, urllib.request
base = os.environ.get("TIKA_BASE", "http://127.0.0.1:9998")
cases = json.loads(sys.stdin.read())
deadline = time.monotonic() + 120
while True:
    try:
        with urllib.request.urlopen(base + "/version", timeout=2) as r:
            version = r.read().decode()
        break
    except (OSError, urllib.error.URLError):
        if time.monotonic() >= deadline:
            raise SystemExit("Tika werd niet binnen 120 seconden bereikbaar")
        time.sleep(1)
results = {"version": version, "cases": {}}
for name, case in cases.items():
    data, headers, method = bytes.fromhex(case["body"]), dict(case["headers"]), "PUT"
    if "config" in case:
        boundary = "rooktest-grens-8d1f"
        data = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"document\"\r\n"
                f"Content-Type: {case['mime']}\r\n\r\n").encode() + data + (
                f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"config\"; filename=\"config.json\"\r\n"
                f"Content-Type: application/json\r\n\r\n{json.dumps(case['config'])}\r\n--{boundary}--\r\n").encode()
        headers["Content-Type"], method = f"multipart/form-data; boundary={boundary}", "POST"
    request = urllib.request.Request(base + case["path"], method=method, data=data, headers=headers)
    try:
        response = urllib.request.urlopen(request, timeout=200)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        results["cases"][name] = {"status": response.code,
                                  "type": response.headers.get("Content-Type", ""),
                                  "body": response.read(2097152).decode("utf-8", errors="replace")}
print(json.dumps(results))
'''


def image_with_marker():
    image = Image.new("L", (1600, 500), 255)
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=90)
    draw.text((80, 100), "GEMEENTE VOORBEELD", fill=0, font=font)
    draw.text((80, 260), MARKER, fill=0, font=font)
    return image


def png_fixture():
    out = io.BytesIO()
    image_with_marker().save(out, format="PNG")
    return out.getvalue()


def pdf(objects):
    data = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(data))
        data += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        data += f"{offset:010d} 00000 n \n".encode()
    data += (f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
             f"startxref\n{xref}\n%%EOF\n").encode()
    return bytes(data)


def text_pdf_fixture():
    content = f"BT /F1 24 Tf 72 720 Td (Gemeente Voorbeeld {MARKER}) Tj ET".encode()
    return pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ])


def image_pdf_fixture():
    image = image_with_marker()
    raw = io.BytesIO()
    image.save(raw, format="JPEG", quality=95)
    jpeg = raw.getvalue()
    width, height = image.size
    content = b"q 576 0 0 180 18 540 cm /Im0 Do Q"
    return pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>",
        f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"\nendstream",
        (f"<< /Type /XObject /Subtype /Image /Width {width} /Height {height} "
         f"/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode "
         f"/Length {len(jpeg)} >>\nstream\n").encode() + jpeg + b"\nendstream",
    ])


def docx_fixture():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as docx:
        docx.writestr("[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/'
            'vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        docx.writestr("_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
            'relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        docx.writestr("word/document.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f'<w:body><w:p><w:r><w:t>Gemeente Voorbeeld {MARKER}</w:t></w:r></w:p></w:body></w:document>')
    return out.getvalue()


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
JSON_TEXT = {"Accept": "application/json"}


EXTRACTOR_LIMITS = {"parse-context": {"timeout-limits": {"totalTaskTimeoutMillis": 240000},
                                      "output-limits": {"writeLimit": 15 * 1024 * 1024, "throwOnWriteLimit": False},
                                      "embedded-limits": {"maxCount": 255}}}
# Everything inside parse-context: Tika ignores top-level keys next to it.
OCR_ONLY = {"parse-context": {**EXTRACTOR_LIMITS["parse-context"], "pdf-parser": {"ocr": {"strategy": "OCR_ONLY"}}}}


def cases(per_request_config):
    plain = {
        "pdf-tekst": ("/tika", text_pdf_fixture(), {"Content-Type": "application/pdf", "Accept": "text/plain"}),
        "docx-tekst": ("/tika", docx_fixture(), {"Content-Type": DOCX, "Accept": "text/plain"}),
        "docx-rmeta": ("/rmeta/text", docx_fixture(), {"Content-Type": DOCX, **JSON_TEXT}),
        "pdf-rmeta": ("/rmeta/text", text_pdf_fixture(), {"Content-Type": "application/pdf", **JSON_TEXT}),
        "afbeelding-ocr": ("/tika", png_fixture(), {"Content-Type": "image/png", "Accept": "text/plain"}),
        "scan-pdf-ocr": ("/rmeta/text", image_pdf_fixture(), {"Content-Type": "application/pdf", **JSON_TEXT}),
    }
    configured = {
        "extractor-docx": (DOCX, docx_fixture(), EXTRACTOR_LIMITS),
        "extractor-scan-pdf": ("application/pdf", image_pdf_fixture(), EXTRACTOR_LIMITS),
        # OCR_ONLY on a PDF that does have a text layer: the page must be OCR'd anyway.
        "extractor-alleen-ocr": ("application/pdf", text_pdf_fixture(), OCR_ONLY),
    }
    out = {name: {"path": path, "body": body, "headers": headers} for name, (path, body, headers) in plain.items()}
    for name, (mime, body, config) in configured.items():
        out[name] = {"path": "/rmeta/config/text", "body": body, "headers": JSON_TEXT, "mime": mime,
                     "config": config, "expect": 200 if per_request_config else 403}
        if not per_request_config:
            break  # One refused request proves the endpoint is closed.
    return out


def normalized(text):
    return " ".join(text.upper().split())


def text_of(name, result):
    if result["status"] != 200:
        raise AssertionError(f"{name}: status {result['status']}: {result['body'][:300]}")
    if CASES[name]["path"].startswith("/rmeta"):
        if not result["type"].startswith("application/json"):
            raise AssertionError(f"{name}: verwacht JSON, kreeg {result['type']}")
        items = json.loads(result["body"])
        if not isinstance(items, list) or not items or not isinstance(items[0], dict):
            raise AssertionError(f"{name}: onverwachte rmeta-vorm")
        errors = [k for item in items for k in item if k.startswith(("tk:exception", "tk:warn"))]
        if errors:
            raise AssertionError(f"{name}: parserfout of grens bereikt {errors}")
        if CASES[name].get("config", {}).get("parse-context", {}).get("pdf-parser") and items[0].get("pdf:ocr-page-count") != "1":
            raise AssertionError(f"{name}: OCR_ONLY niet toegepast (pdf:ocr-page-count={items[0].get('pdf:ocr-page-count')})")
        return " ".join(str(item.get("tk:content", "")) for item in items)
    return result["body"]


CASES = {}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("image", nargs="?")
    parser.add_argument("--url", help="een draaiende Tika in plaats van een image")
    parser.add_argument("--per-request-config", action="store_true",
                        help="het image staat config per verzoek toe (de upload-Tika voor de documentextractor)")
    args = parser.parse_args()
    if bool(args.image) == bool(args.url):
        parser.error("geef een image of --url")
    CASES.update(cases(args.per_request_config))
    payload = {name: {**case, "body": case["body"].hex()} for name, case in CASES.items()}
    if args.url:
        probe = subprocess.run([sys.executable, "-c", PROBE], input=json.dumps(payload), capture_output=True,
                               text=True, timeout=900, env={"TIKA_BASE": args.url.rstrip("/")})
        if probe.returncode != 0:
            raise SystemExit(f"Probe mislukt: {probe.stderr.strip()[-2000:]}")
        report(args.url, json.loads(probe.stdout))
        return
    container = subprocess.run(
        ["docker", "run", "--detach", "--publish", "127.0.0.1::9998", "--memory", "2g", "--cpus", "2",
         "--pids-limit", "512", args.image], check=True, capture_output=True, text=True).stdout.strip()
    try:
        port = subprocess.run(["docker", "port", container, "9998/tcp"], check=True, capture_output=True,
                              text=True).stdout.split()[0].rsplit(":", 1)[1]
        probe = subprocess.run([sys.executable, "-c", PROBE], input=json.dumps(payload), capture_output=True,
                               text=True, timeout=900, env={"TIKA_BASE": f"http://127.0.0.1:{port}"})
        if probe.returncode != 0:
            logs = subprocess.run(["docker", "logs", container], capture_output=True, text=True)
            print((logs.stdout + logs.stderr)[-5000:], file=sys.stderr)
            raise SystemExit(f"Probe mislukt: {probe.stderr.strip()[-2000:]}")
        results = json.loads(probe.stdout)
    finally:
        subprocess.run(["docker", "rm", "--force", container], capture_output=True)
    report(args.image, results)


def report(label, results):
    print(f"Tika: {results['version'].strip()}")
    failures = []
    for name, result in results["cases"].items():
        try:
            if CASES[name].get("expect") == 403:
                if result["status"] != 403:
                    raise AssertionError(f"{name}: config per verzoek moet geweigerd worden, kreeg {result['status']}")
                print(f"OK   {name} (geweigerd)")
                continue
            text = text_of(name, result)
            if MARKER not in normalized(text):
                raise AssertionError(f"{name}: '{MARKER}' niet gevonden in: {normalized(text)[:200]!r}")
            print(f"OK   {name}")
        except AssertionError as error:
            failures.append(str(error))
            print(f"FOUT {error}")
    if failures:
        print(f"::error::{label}: {len(failures)} van {len(results['cases'])} rooktests mislukt")
        raise SystemExit(1)
    print(f"{label}: alle {len(results['cases'])} rooktests geslaagd")


if __name__ == "__main__":
    main()

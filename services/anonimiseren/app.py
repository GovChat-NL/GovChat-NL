"""Internal service of the Anonimiseren app. It keeps no state and stores
nothing: every request carries the PDF and gets its answer back. The service
has no outbound network use; detection runs locally."""
from __future__ import annotations

import hmac
import io
import json
import os
import threading

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response

import detect
import pdfwork

MAX_BYTES = int(os.environ.get("ANONIMISEREN_SERVICE_MAX_BYTES", str(50 * 1024 * 1024)))
MAX_PAGES = int(os.environ.get("ANONIMISEREN_SERVICE_MAX_PAGES", "1000"))
TOKEN = os.environ.get("ANONIMISEREN_SERVICE_TOKEN", "")


def _fail(status: int, code: str):
    raise HTTPException(status_code=status, detail={"code": code})


_STATUS = {"UNSUPPORTED_FORMAT": 415, "ENCRYPTED_DOCUMENT": 422, "UNREADABLE_DOCUMENT": 422, "EMPTY_DOCUMENT": 422, "TOO_MANY_PAGES": 413, "PAGE_TOO_LARGE": 413}


def _authorise(authorization: str | None) -> None:
    if TOKEN and not hmac.compare_digest(authorization or "", f"Bearer {TOKEN}"):
        _fail(401, "UNAUTHORIZED")


async def _read(file: UploadFile) -> bytes:
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        _fail(413, "UPLOAD_TOO_LARGE")
    if not data.strip():
        _fail(422, "EMPTY_DOCUMENT")
    # Leading junk before the header is allowed; every reader then sees the same bytes.
    header = data[:1024].find(b"%PDF-")
    return data[header:] if header > 0 else data


def _spec(value: str) -> dict:
    try:
        spec = json.loads(value)
    except ValueError:
        _fail(400, "INVALID_INPUT")
    if not isinstance(spec, dict):
        _fail(400, "INVALID_INPUT")
    return spec


def _pages(data: bytes, max_pages: int, hidden: list | None = None):
    """The text of every page. With `hidden`, that list receives per page the
    words a reader does not see (see pdfwork.hidden_words)."""
    with pdfwork.LOCK:
        document = pdfwork.open_document(data, max_pages)
        try:
            pages = []
            for index in range(len(document)):
                page = document[index]
                content = pdfwork.read_page(page)
                pages.append(content)
                if hidden is not None:
                    hidden.append(pdfwork.hidden_words(content, pdfwork.render_page(page, pdfwork.CHECK_WIDTH)) if any(content.boxes) else [])
                page.close()
            return pages
        finally:
            document.close()


def _rects(value) -> list[list[float]]:
    if not isinstance(value, list) or not 1 <= len(value) <= 200:
        _fail(400, "INVALID_INPUT")
    rects = []
    for rect in value:
        if not isinstance(rect, list) or len(rect) != 4 or any(not isinstance(n, (int, float)) or isinstance(n, bool) for n in rect):
            _fail(400, "INVALID_INPUT")
        x, y, w, h = (float(n) for n in rect)
        if not (0 <= x <= 1 and 0 <= y <= 1 and 0 < w <= 1 and 0 < h <= 1):
            _fail(400, "INVALID_INPUT")
        rects.append([x, y, min(w, 1 - x), min(h, 1 - y)])
    return rects


def create_app() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    # Load the name lists while the server starts, not on the first document.
    threading.Thread(target=detect.warm, daemon=True).start()

    @app.exception_handler(pdfwork.PdfError)
    async def pdf_error(request, error: pdfwork.PdfError):
        return JSONResponse({"code": error.code}, status_code=_STATUS.get(error.code, 422))

    @app.exception_handler(HTTPException)
    async def http_error(request, error: HTTPException):
        detail = error.detail if isinstance(error.detail, dict) else {"code": "REQUEST_FAILED"}
        return JSONResponse(detail, status_code=error.status_code)

    @app.get("/health")
    def health():
        detect.warm()
        return {"ok": True}

    @app.post("/analyze")
    async def analyze(file: UploadFile = File(...), spec: str = Form("{}"), authorization: str | None = Header(None)):
        """Pages, their text and the proposals found by the local rules."""
        _authorise(authorization)
        options = _spec(spec)
        max_pages = min(MAX_PAGES, int(options.get("maxPages") or MAX_PAGES))
        hidden: list = []
        pages = _pages(await _read(file), max_pages, hidden)
        findings = []
        for index, page in enumerate(pages):
            for hit in detect.detect(page.text):
                rects = pdfwork.span_rects(page, hit["start"], hit["end"])
                if rects:
                    findings.append({"page": index, "kind": hit["kind"], "text": " ".join(page.text[hit["start"]:hit["end"]].split()), "rects": rects})
        return {
            "pages": [{"width": round(p.width, 2), "height": round(p.height, 2), "hasText": any(p.boxes), "hiddenWords": len(hidden[i])} for i, p in enumerate(pages)],
            "findings": findings,
            # Only used for the optional second check by the language model.
            "texts": [p.text for p in pages] if options.get("texts") else None,
        }

    @app.post("/find")
    async def find(file: UploadFile = File(...), spec: str = Form(...), authorization: str | None = Header(None)):
        """Every place where the given fragments occur. An item without a
        page is searched in the whole document."""
        _authorise(authorization)
        options = _spec(spec)
        items = options.get("items")
        if not isinstance(items, list) or not 1 <= len(items) <= 2000:
            _fail(400, "INVALID_INPUT")
        pages = _pages(await _read(file), MAX_PAGES)
        matches = []
        for number, item in enumerate(items):
            text = item.get("text") if isinstance(item, dict) else None
            if not isinstance(text, str) or not 2 <= len(text.strip()) <= 2000:
                _fail(400, "INVALID_INPUT")
            only = item.get("page")
            for index, page in enumerate(pages):
                if only is not None and only != index:
                    continue
                for start, end in pdfwork.find_text(page, text.strip()):
                    rects = pdfwork.span_rects(page, start, end)
                    if rects:
                        matches.append({"item": number, "page": index, "text": " ".join(page.text[start:end].split()), "rects": rects})
                    if len(matches) > 20000:
                        _fail(413, "TOO_MANY_MATCHES")
        return {"matches": matches}

    @app.post("/render")
    async def render(file: UploadFile = File(...), page: int = Form(...), width: int = Form(1100), authorization: str | None = Header(None)):
        _authorise(authorization)
        if not 200 <= width <= 3000:
            _fail(400, "INVALID_INPUT")
        data = await _read(file)
        with pdfwork.LOCK:
            document = pdfwork.open_document(data, MAX_PAGES)
            try:
                if not 0 <= page < len(document):
                    _fail(404, "NOT_FOUND")
                image = pdfwork.render_page(document[page], width)
            finally:
                document.close()
        output = io.BytesIO()
        image.save(output, format="PNG")
        return Response(output.getvalue(), media_type="image/png", headers={"Cache-Control": "no-store"})

    @app.post("/redact")
    async def redact(file: UploadFile = File(...), spec: str = Form(...), authorization: str | None = Header(None)):
        _authorise(authorization)
        options = _spec(spec)
        mode, style, dpi = options.get("mode", "hybride"), options.get("style", "zwart"), options.get("dpi", 200)
        if mode not in ("hybride", "beeld") or style not in ("zwart", "wit") or not isinstance(dpi, int) or not 100 <= dpi <= 300:
            _fail(400, "INVALID_INPUT")
        items = options.get("redactions")
        if not isinstance(items, list) or len(items) > 20000:
            _fail(400, "INVALID_INPUT")
        by_page: dict[int, list[dict]] = {}
        for item in items:
            if not isinstance(item, dict) or not isinstance(item.get("page"), int) or isinstance(item.get("page"), bool) or item["page"] < 0:
                _fail(400, "INVALID_INPUT")
            label = item.get("label", "")
            if not isinstance(label, str) or len(label) > 24 or not all(ch.isalnum() or ch in " .-" for ch in label):
                _fail(400, "INVALID_INPUT")
            by_page.setdefault(item["page"], []).append({"rects": _rects(item.get("rects")), "label": label})
        data = await _read(file)
        with pdfwork.LOCK:
            document = pdfwork.open_document(data, MAX_PAGES)
            count = len(document)
            document.close()
        if any(index >= count for index in by_page):
            _fail(400, "INVALID_INPUT")
        result, report = pdfwork.redact(data, by_page, mode=mode, dpi=dpi, style=style, labels=options.get("labels", True) is not False, max_pages=MAX_PAGES)
        if not report["ok"]:
            # Never hand out a file that still has text under a bar.
            _fail(500, "VERIFICATION_FAILED")
        return Response(result, media_type="application/pdf", headers={"Cache-Control": "no-store", "X-Anonimiseren-Report": json.dumps(report)})

    return app

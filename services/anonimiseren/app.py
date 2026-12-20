"""Internal service of the Anonimiseren app. It keeps no state and stores
nothing: every request carries the PDF and gets its answer back. The service
has no outbound network use; detection runs locally."""
from __future__ import annotations

import hmac
import io
import json
import os
import threading

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response

import audit
import convert
import detect
import mail
import msg
import ocr
import office
import pdfwork

MAX_BYTES = int(os.environ.get("ANONIMISEREN_SERVICE_MAX_BYTES", str(50 * 1024 * 1024)))
MAX_PAGES = int(os.environ.get("ANONIMISEREN_SERVICE_MAX_PAGES", "1000"))
# A chat message, not a document: the chat sends the text it is about to send to the model.
MAX_TEXT = 50_000
TOKEN = os.environ.get("ANONIMISEREN_SERVICE_TOKEN", "")

# One file is converted at a time: a large photo or a Word document takes a lot of memory.
CONVERTING = threading.Lock()


def _fail(status: int, code: str):
    raise HTTPException(status_code=status, detail={"code": code})


_STATUS = {"UNSUPPORTED_FORMAT": 415, "ENCRYPTED_DOCUMENT": 422, "UNREADABLE_DOCUMENT": 422, "EMPTY_DOCUMENT": 422, "TOO_MANY_PAGES": 413, "PAGE_TOO_LARGE": 413, "OCR_FAILED": 502, "CONVERTER_MISSING": 501, "CONVERSION_FAILED": 422}


# A chat message is read in pieces of at most a page. Some rules take time that
# grows with the square of a long run of the same character; per piece that
# stays below a second, as for a page of a document.
CHUNK = 4_000


def _chunks(text: str):
    """(offset, piece) pairs that cover `text`, cut at a line break or a space."""
    start = 0
    while start < len(text):
        end = min(len(text), start + CHUNK)
        if end < len(text):
            cut = max(text.rfind("\n", start, end), text.rfind(" ", start, end))
            if cut > start + CHUNK // 2:
                end = cut + 1
        yield start, text[start:end]
        start = end


def _utf16(text: str, index: int) -> int:
    """Place `index` (in code points) of `text` in UTF-16 code units."""
    return index + sum(1 for ch in text[:index] if ord(ch) > 0xFFFF)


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


def _language(options: dict) -> str | None:
    """The OCR languages for this call, or None when OCR is off or not installed."""
    wanted = options.get("ocr")
    if not wanted or not ocr.available()["ocr"]:
        return None
    if not isinstance(wanted, str) or len(wanted) > 60:
        _fail(400, "INVALID_INPUT")
    return ocr.languages(wanted)


# A picture this large can hold a line of text (a pasted screenshot, a stamp with a name).
IMAGE_SHARE = 0.015


def _with_ocr(document_key: str, index: int, language: str, page, content):
    """The page text plus what OCR reads: the whole page for a scan, the words
    inside pictures for a page with text. Returns (text, kind) with kind
    "pagina", "afbeeldingen" or ""."""
    if not any(content.boxes):
        read = ocr.cached(document_key, index, language, page, content)
        return (read, "pagina") if any(read.boxes) else (content, "")
    if pdfwork.image_share(page) < IMAGE_SHARE:
        return content, ""
    both = pdfwork.merged(content, ocr.cached(document_key, index, language, page, content))
    return both, "afbeeldingen" if both is not content else ""


def _pages(data: bytes, max_pages: int, info: list | None = None, language: str | None = None, select: set | None = None):
    """The text of every page. `info` receives per page: the number of words a
    reader does not see (see pdfwork.hidden_words), whether the page has
    pictures that may hold text, and how OCR was used. With `language`, scans
    and pictures are read by OCR. With `select`, only those pages are read;
    the others are returned empty."""
    document_key = ocr.key(data) if language else ""
    with pdfwork.LOCK:
        document = pdfwork.open_document(data, max_pages)
        try:
            pages = []
            for index in range(len(document)):
                page = document[index]
                if select is not None and index not in select:
                    width, height = pdfwork._display_size(page)
                    pages.append(pdfwork.PageText(width, height, "", []))
                    if info is not None:
                        info.append(None)
                    page.close()
                    continue
                content = pdfwork.read_page(page)
                details = {"hasText": any(content.boxes), "hiddenWords": 0, "images": False, "ocr": ""}
                if info is not None:
                    details["images"] = pdfwork.image_share(page) >= IMAGE_SHARE
                    if details["hasText"]:
                        details["hiddenWords"] = len(pdfwork.hidden_words(content, pdfwork.render_page(page, pdfwork.CHECK_WIDTH)))
                if language:
                    content, details["ocr"] = _with_ocr(document_key, index, language, page, content)
                pages.append(content)
                if info is not None:
                    info.append(details)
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
        return {"ok": True, **ocr.available(), "office": office.available()}

    @app.post("/analyze")
    async def analyze(file: UploadFile = File(...), spec: str = Form("{}"), authorization: str | None = Header(None)):
        """Pages, their text and the proposals found by the local rules."""
        _authorise(authorization)
        options = _spec(spec)
        max_pages = min(MAX_PAGES, int(options.get("maxPages") or MAX_PAGES))
        # With `pages`, only those pages are read: a long scan is analysed a few pages at a time.
        select = options.get("pages")
        if select is not None and (not isinstance(select, list) or not 1 <= len(select) <= 50 or any(not isinstance(n, int) or isinstance(n, bool) or n < 0 for n in select)):
            _fail(400, "INVALID_INPUT")
        info: list = []
        pages = _pages(await _read(file), max_pages, info, _language(options), set(select) if select is not None else None)
        findings = []
        for index, page in enumerate(pages):
            for hit in detect.detect(page.text):
                rects = pdfwork.span_rects(page, hit["start"], hit["end"])
                if rects:
                    findings.append({"page": index, "kind": hit["kind"], "text": " ".join(page.text[hit["start"]:hit["end"]].split()), "rects": rects})
        return {
            # A page that was not read in this call (see `pages`) only has its size.
            "pages": [{"width": round(p.width, 2), "height": round(p.height, 2), **(info[i] or {"skipped": True})} for i, p in enumerate(pages)],
            "findings": findings,
            # Only used for the optional second check by the language model.
            "texts": [p.text for p in pages] if options.get("texts") else None,
        }

    @app.post("/detect-text")
    async def detect_text(request: Request, authorization: str | None = Header(None)):
        """Proposals in a plain text, for hiding personal data in the chat.
        Places are counted in UTF-16 code units, as JavaScript in the browser
        counts them. The text is not stored or logged."""
        _authorise(authorization)
        try:
            body = await request.json()
        except ValueError:
            _fail(400, "INVALID_INPUT")
        text = body.get("text") if isinstance(body, dict) else None
        if not isinstance(text, str):
            _fail(400, "INVALID_INPUT")
        if len(text) > MAX_TEXT:
            _fail(413, "TEXT_TOO_LONG")
        hits = []
        for offset, part in _chunks(text):
            hits += [{**hit, "start": _utf16(text, offset + hit["start"]), "end": _utf16(text, offset + hit["end"])} for hit in detect.detect(part)]
        return {"hits": hits}

    @app.post("/find")
    async def find(file: UploadFile = File(...), spec: str = Form(...), authorization: str | None = Header(None)):
        """Every place where the given fragments occur. An item without a
        page is searched in the whole document."""
        _authorise(authorization)
        options = _spec(spec)
        items = options.get("items")
        if not isinstance(items, list) or not 1 <= len(items) <= 2000:
            _fail(400, "INVALID_INPUT")
        pages = _pages(await _read(file), MAX_PAGES, language=_language(options))
        matches = []
        searches = []
        for item in items:
            # A fragment of text, a pattern (# digit, @ letter, * piece of a word) or a ready-made search.
            if not isinstance(item, dict) or sum(key in item for key in ("text", "pattern", "preset")) != 1:
                _fail(400, "INVALID_INPUT")
            if "preset" in item:
                regex = pdfwork.PRESETS.get(item["preset"]) if isinstance(item["preset"], str) else None
            elif "pattern" in item:
                regex = pdfwork.pattern_regex(item["pattern"]) if isinstance(item["pattern"], str) and len(item["pattern"]) <= 200 else None
            else:
                regex = False
                if not isinstance(item["text"], str) or not 2 <= len(item["text"].strip()) <= 2000:
                    _fail(400, "INVALID_INPUT")
            if regex is None:
                _fail(400, "INVALID_PATTERN")
            searches.append(regex)
        for number, item in enumerate(items):
            only = item.get("page")
            for index, page in enumerate(pages):
                if only is not None and only != index:
                    continue
                for start, end in (pdfwork.find_regex(page, searches[number]) if searches[number] else pdfwork.find_text(page, item["text"].strip())):
                    rects = pdfwork.span_rects(page, start, end)
                    if rects:
                        matches.append({"item": number, "page": index, "text": " ".join(page.text[start:end].split()), "rects": rects})
                    if len(matches) > 20000:
                        _fail(413, "TOO_MANY_MATCHES")
        return {"matches": matches}

    @app.post("/convert")
    async def to_pdf(file: UploadFile = File(...), spec: str = Form("{}"), authorization: str | None = Header(None)):
        """A picture, a Word document or an e-mail as a PDF. In a PDF, filled-in form fields and visible notes become part of the page."""
        _authorise(authorization)
        options = _spec(spec)
        max_pages = options.get("maxPages", MAX_PAGES)
        if not isinstance(max_pages, int) or isinstance(max_pages, bool) or not 1 <= max_pages <= MAX_PAGES:
            _fail(400, "INVALID_INPUT")
        data = await _read(file)
        if not data.startswith(b"%PDF-"):
            with CONVERTING:
                if convert.is_image(data):
                    data = convert.to_pdf(data, max_pages)
                elif mail.recognise(data):
                    data = mail.to_pdf(data, max_pages)
                elif msg.recognise(data):
                    data = msg.to_pdf(data, max_pages)
                else:
                    data = office.to_pdf(data, max_pages)
            return Response(data, media_type="application/pdf", headers={"Cache-Control": "no-store"})
        data, pages = pdfwork.flattened(data, max_pages)
        return Response(data, media_type="application/pdf", headers={"Cache-Control": "no-store", "X-Flattened-Pages": str(pages)})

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
            text = item.get("text", "")
            if not isinstance(text, str) or len(text) > 600:
                _fail(400, "INVALID_INPUT")
            by_page.setdefault(item["page"], []).append({"rects": _rects(item.get("rects")), "label": label, "text": text})
        # Places where the reviewer decided not to redact: a redacted value may stay readable there.
        allowed: dict[int, list] = {}
        kept = options.get("allowed", [])
        if not isinstance(kept, list) or len(kept) > 20000:
            _fail(400, "INVALID_INPUT")
        for item in kept:
            if not isinstance(item, dict) or not isinstance(item.get("page"), int) or isinstance(item.get("page"), bool) or item["page"] < 0:
                _fail(400, "INVALID_INPUT")
            allowed.setdefault(item["page"], []).extend(_rects(item.get("rects")))
        # The final check reads finished pages with OCR too, also when the document itself had text.
        # The legal grounds that were used, for a closing page that explains the codes.
        legend = options.get("legend", [])
        if not isinstance(legend, list) or len(legend) > 40:
            _fail(400, "INVALID_INPUT")
        for row in legend:
            if (not isinstance(row, dict) or set(row) != {"code", "text", "count"} or not isinstance(row["code"], str) or not 1 <= len(row["code"]) <= 24
                    or not isinstance(row["text"], str) or not 1 <= len(row["text"]) <= 200 or not row["text"].isprintable()
                    or not all(ch.isalnum() or ch in " .-" for ch in row["code"]) or not isinstance(row["count"], int) or isinstance(row["count"], bool) or not 0 <= row["count"] <= 100000):
                _fail(400, "INVALID_INPUT")
            try:
                row["text"].encode("cp1252")
            except UnicodeEncodeError:
                _fail(400, "INVALID_INPUT")
        ocr_pages, audit_ocr = options.get("auditOcrPages", 0), options.get("auditOcr", "")
        if not isinstance(ocr_pages, int) or isinstance(ocr_pages, bool) or not 0 <= ocr_pages <= 5000 or not isinstance(audit_ocr, str) or len(audit_ocr) > 60:
            _fail(400, "INVALID_INPUT")
        audit_language = ocr.languages(audit_ocr) if audit_ocr and ocr_pages and ocr.available()["ocr"] else None
        data = await _read(file)
        with pdfwork.LOCK:
            document = pdfwork.open_document(data, MAX_PAGES)
            count = len(document)
            document.close()
        if any(index >= count for index in by_page) or any(index >= count for index in allowed):
            _fail(400, "INVALID_INPUT")
        language = _language(options)
        document_key = ocr.key(data) if language else ""
        # A scanned page that was read by OCR keeps its readable words in the result.
        reader = (lambda index, page, content: _with_ocr(document_key, index, language, page, content)[0]) if language else None
        labels = options.get("labels", True) is not False
        found = audit.Values()
        result, built = pdfwork.redact(data, by_page, mode=mode, dpi=dpi, style=style, labels=labels, max_pages=MAX_PAGES, reader=reader, watch=found.page, legend=legend)
        if legend:
            # The legend is text of the app itself; a redacted word may occur in it.
            allowed.setdefault(count, []).append([0.0, 0.0, 1.0, 1.0])
        # The finished file is read back as a stranger would read it.
        report = audit.run(data, result, by_page, allowed=allowed, style=style, labels=labels, max_pages=MAX_PAGES, reader=reader, language=audit_language, ocr_pages=ocr_pages, found=found)
        report["hiddenWords"] = built["hiddenWords"]
        if not report["ok"]:
            # Never hand out a file that fails the check; the caller hears what failed and where.
            return JSONResponse({"code": "VERIFICATION_FAILED", "report": report}, status_code=422, headers={"Cache-Control": "no-store"})
        del report["remaining"]
        return Response(result, media_type="application/pdf", headers={"Cache-Control": "no-store", "X-Anonimiseren-Report": json.dumps(report)})

    @app.post("/review")
    async def review(file: UploadFile = File(...), spec: str = Form(...), authorization: str | None = Header(None)):
        """The document with every decision marked and nothing removed, for a second reader."""
        _authorise(authorization)
        options = _spec(spec)
        dpi, items = options.get("dpi", 130), options.get("marks")
        if not isinstance(dpi, int) or isinstance(dpi, bool) or not 100 <= dpi <= 300 or not isinstance(items, list) or len(items) > 20000:
            _fail(400, "INVALID_INPUT")
        by_page: dict[int, list[dict]] = {}
        for item in items:
            if not isinstance(item, dict) or not isinstance(item.get("page"), int) or isinstance(item.get("page"), bool) or item["page"] < 0:
                _fail(400, "INVALID_INPUT")
            label, state = item.get("label", ""), item.get("state")
            if state not in ("lakken", "niet", "open") or not isinstance(label, str) or len(label) > 24 or not all(ch.isalnum() or ch in " .-" for ch in label):
                _fail(400, "INVALID_INPUT")
            by_page.setdefault(item["page"], []).append({"rects": _rects(item.get("rects")), "label": label, "state": state})
        data = await _read(file)
        with pdfwork.LOCK:
            document = pdfwork.open_document(data, MAX_PAGES)
            count = len(document)
            document.close()
        if any(index >= count for index in by_page):
            _fail(400, "INVALID_INPUT")
        return Response(pdfwork.review_copy(data, by_page, dpi=dpi, max_pages=MAX_PAGES), media_type="application/pdf", headers={"Cache-Control": "no-store"})

    return app

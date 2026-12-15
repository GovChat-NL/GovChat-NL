"""The final check on a redacted PDF, run after every export.

The redaction itself is trusted as little as possible: the finished file is
read back as a stranger would read it. Five questions are asked, and the file
only leaves the service when every answer is "no":

1. tekst      Can a redacted value still be read in the text of the file?
2. ocr        Can it still be read in the picture of a page?
3. bytes      Is it anywhere in the bytes of the file, also inside packed parts?
4. structuur  Does the file carry anything besides pages: metadata, attachments,
              notes, form fields, scripts, layers, thumbnails, bookmarks or an
              earlier version of itself?
5. pixels     Is every bar really a closed bar in the picture, on a page that
              consists of one flat picture, with nothing underneath?

A redacted value that is readable somewhere else is reported with its place.
Where the reviewer decided "do not redact" at that place it is only counted.
"""
from __future__ import annotations

import io
import re
import unicodedata
import zlib

import pypdfium2.raw as raw
from PIL import Image, ImageChops
from pypdf import PdfReader
from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject

import pdfwork

# A value shorter than this (letters and digits only) is too common to search for.
MIN_LETTERS = 3
MIN_DIGITS = 5
MAX_VALUE = 160
# An area this large is a redacted block, not a value to look for elsewhere.
MAX_AREA = 0.2
# Between two letters of one value at most this many other characters: "J a n", "Jan-\nsen".
MAX_GAP = 3
MAX_REMAINING = 500
OCR_DPI = 200

# Keys that have no place in a file that only shows pages.
FORBIDDEN_KEYS = {
    "/Metadata", "/PieceInfo", "/Thumb", "/AA", "/OpenAction", "/Names", "/Outlines", "/AcroForm", "/OCProperties", "/OC",
    "/Annots", "/JS", "/JavaScript", "/EmbeddedFiles", "/EF", "/StructTreeRoot", "/Threads", "/Dests", "/Perms", "/Collection", "/AF",
}
FORBIDDEN_TYPES = {"/Annot", "/OCG", "/OCMD", "/Filespec", "/EmbeddedFile", "/Metadata", "/Action", "/Sig", "/Outlines", "/StructTreeRoot", "/StructElem"}
CATALOG_KEYS = {"/Type", "/Pages"}
INFO_KEYS = {"/Producer"}


def letters(text: str) -> tuple[str, list[int]]:
    """Only the letters and digits of `text`, in lower case, with for each the
    position it came from. Spaces, hyphens and line breaks fall away, so a value
    is found again when it is spaced out or broken over two lines."""
    out, origin = [], []
    for index, char in enumerate(text):
        for part in unicodedata.normalize("NFKC", char).casefold():
            if part.isalnum():
                out.append(part)
                origin.append(index)
    return "".join(out), origin


def searchable(value: str) -> str:
    """The form in which a value is searched, or "" when it is too short or too long."""
    plain = letters(value)[0]
    if len(value) > MAX_VALUE or len(plain) < MIN_LETTERS or (plain.isdigit() and len(plain) < MIN_DIGITS):
        return ""
    return plain


def occurrences(content: pdfwork.PageText, needles: dict[str, str]):
    """Where the values stand on a page. Yields (needle, first, last) as positions in the text."""
    plain, origin = letters(content.text)
    text = content.text
    for needle in needles:
        start = plain.find(needle)
        while start >= 0:
            end = start + len(needle)
            first, last = origin[start], origin[end - 1]
            whole = (first == 0 or not text[first - 1].isalnum()) and (last + 1 >= len(text) or not text[last + 1].isalnum())
            close = all(origin[i + 1] - origin[i] <= MAX_GAP + 1 for i in range(start, end - 1))
            if whole and close:
                yield needle, first, last
            start = plain.find(needle, start + 1)


def _inside(box, rects, margin=0.0) -> bool:
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return any(x - margin <= cx <= x + w + margin and y - margin <= cy <= y + h + margin for x, y, w, h in rects)


def _under(content: pdfwork.PageText, rects) -> list[str]:
    """The pieces of text that stand under the bars, split where a bar ends."""
    pieces, current = [], []
    for char, box in zip(content.text, content.boxes):
        if box is None:
            if current:
                current.append(" ")
        elif _inside(box, rects):
            current.append(char)
        elif current:
            pieces.append("".join(current))
            current = []
    if current:
        pieces.append("".join(current))
    return pieces


class Values:
    """What was redacted, read from the original: the text the caller named and
    the text that stands under each bar. `needles` maps the searchable form to
    the value; `skipped` counts redactions that are no value to search for
    (large areas, short codes)."""

    def __init__(self):
        self.needles: dict[str, str] = {}
        self.skipped = 0

    def page(self, content: pdfwork.PageText, items: list[dict]) -> None:
        for item in items:
            texts = [item.get("text") or ""]
            if sum(w * h for _, _, w, h in item["rects"]) <= MAX_AREA:
                texts += _under(content, item["rects"])
            usable = 0
            for text in texts:
                text = " ".join(text.split())
                key = searchable(text)
                if key:
                    self.needles.setdefault(key, text)
                    usable += 1
            self.skipped += 0 if usable else 1


def values(source: bytes, redactions: dict[int, list[dict]], max_pages: int, reader=None) -> Values:
    """Read the redacted values from the original when the redaction did not pass them on."""
    found = Values()
    with pdfwork.LOCK:
        document = pdfwork.open_document(source, max_pages)
        try:
            for index, items in redactions.items():
                if not items:
                    continue
                page = document[index]
                content = pdfwork.read_page(page)
                if reader:
                    content = reader(index, page, content)
                page.close()
                found.page(content, items)
        finally:
            document.close()
    return found


def _rects_of(content: pdfwork.PageText, first: int, last: int) -> list[list[float]]:
    return pdfwork.span_rects(content, first, last + 1)


def _read_picture(page, content: pdfwork.PageText, language: str) -> pdfwork.PageText:
    """What OCR reads in the finished page. Called with pdfwork.LOCK held."""
    import ocr
    image = pdfwork.render_page(page, max(200, int(content.width / 72 * OCR_DPI)))
    pdfwork.LOCK.release()
    try:
        words = ocr._recognise(image, language)
    finally:
        pdfwork.LOCK.acquire()
    width, height = image.size
    chars, boxes, line = [], [], None
    for word in words:
        if chars:
            chars.append("\n" if word["line"] != line else " ")
            boxes.append(None)
        line = word["line"]
        x0, y0, x1, y1 = word["box"]
        count = len(word["text"])
        for position, char in enumerate(word["text"]):
            chars.append(char)
            boxes.append((max(0.0, (x0 + (x1 - x0) * position / count) / width), max(0.0, y0 / height), min(1.0, (x0 + (x1 - x0) * (position + 1) / count) / width), min(1.0, y1 / height)))
    return pdfwork.PageText(content.width, content.height, "".join(chars), boxes)


def _flat(page) -> bool:
    """A rebuilt page: one picture over the whole sheet and text that is not drawn."""
    pictures = 0
    for item in page.get_objects(max_depth=1):
        if item.type == raw.FPDF_PAGEOBJ_IMAGE:
            pictures += 1
            left, bottom, right, top = item.get_bounds()
            width, height = page.get_size()
            if left > 1 or bottom > 1 or right < width - 1 or top < height - 1:
                return False
        elif item.type == raw.FPDF_PAGEOBJ_TEXT:
            if raw.FPDFTextObj_GetTextRenderMode(item.raw) != raw.FPDF_TEXTRENDERMODE_INVISIBLE:
                return False
        else:
            # A drawn shape or a nested form could be a cover over readable content.
            return False
    return pictures == 1


def _picture(page) -> Image.Image:
    """The picture a rebuilt page consists of, as it is stored; any other page as a viewer draws it."""
    if _flat(page):
        for item in page.get_objects(max_depth=1):
            if item.type == raw.FPDF_PAGEOBJ_IMAGE:
                return item.get_bitmap(render=False).to_pil().convert("L")
    return pdfwork.render_page(page, pdfwork.CHECK_WIDTH * 2).convert("L")


def _bars(page, items, style: str, labels: bool) -> tuple[int, int]:
    """Compare every bar in the picture of the page with a bar as it should be.
    Returns (bars, bars that differ)."""
    image = _picture(page)
    width, height = image.size
    expected = Image.new("RGB", image.size, (255, 255, 255))
    for item in items:
        pdfwork._paint(expected, item["rects"], item.get("label", "") if labels else "", style)
    difference = ImageChops.difference(image, expected.convert("L")).point(lambda value: 255 if value > 72 else 0)
    total = wrong = 0
    for item in items:
        for x, y, w, h in item["rects"]:
            box = (max(0, int(x * width) + 1), max(0, int(y * height) + 1), min(width, int((x + w) * width)), min(height, int((y + h) * height)))
            if box[2] <= box[0] or box[3] <= box[1]:
                continue
            total += 1
            size = (box[2] - box[0]) * (box[3] - box[1])
            deviating = difference.crop(box).histogram()[255] / size
            # The bar itself, apart from the letters of the legal ground printed in it.
            shades = image.crop(box).histogram()
            closed = (sum(shades[192:]) if style == "wit" else sum(shades[:64])) / size
            if deviating > 0.02 or closed < 0.6:
                wrong += 1
    return total, wrong


_STREAM = re.compile(rb"stream\r?\n(.*?)\r?\n?endstream", re.S)
_PICTURE = re.compile(rb"/Subtype\s*/Image")


def _layers(data: bytes):
    """The bytes of the file as they are, and every packed part unpacked.
    Pixel data of pictures is left out: it holds no text and is checked as a picture."""
    position = 0
    for match in _STREAM.finditer(data):
        head = data[max(position, match.start() - 2000):match.start()]
        yield data[position:match.start()]
        position = match.end()
        if _PICTURE.search(head[head.rfind(b" obj"):] if b" obj" in head else head):
            continue
        body = match.group(1)
        yield body
        try:
            yield zlib.decompressobj().decompress(body, 64 * 1024 * 1024)
        except zlib.error:
            pass
    yield data[position:]


_HEX = re.compile(rb"<([0-9A-Fa-f\s]{8,})>")
_OCTAL = re.compile(rb"\\([0-7]{1,3})")
_ESCAPED = re.compile(rb"\\(\r?\n|[()\\])")


def _spellings(layer: bytes):
    """A string in a PDF can be written plainly, with escapes (\\055 for a hyphen)
    or in hexadecimal (<0053...>). Yields the layer in each reading."""
    yield layer
    if b"\\" in layer:
        plain = _OCTAL.sub(lambda match: bytes([int(match.group(1), 8) & 255]), layer)
        yield _ESCAPED.sub(lambda match: b"" if match.group(1)[-1:] == b"\n" else match.group(1), plain)
    decoded = []
    for match in _HEX.finditer(layer):
        digits = bytes(char for char in match.group(1) if char not in b" \t\r\n\f")
        try:
            decoded.append(bytes.fromhex((digits + b"0" * (len(digits) % 2)).decode()))
        except ValueError:
            continue
    if decoded:
        yield b"\n".join(decoded)


def _encodings(value: str, plain: str) -> set[bytes]:
    forms = set()
    for text in {value.lower(), plain}:
        for encoding in ("cp1252", "utf-8", "utf-16-be"):
            try:
                forms.add(text.encode(encoding).lower())
            except UnicodeEncodeError:
                continue
    return {form for form in forms if len(form) >= 4}


def in_bytes(data: bytes, needles: dict[str, str]) -> set[str]:
    """The values that occur somewhere in the bytes of the file."""
    forms = {key: _encodings(value, key) for key, value in needles.items()}
    hits: set[str] = set()
    for layer in _layers(data):
        for spelling in _spellings(layer):
            spelling = spelling.lower()
            for key, variants in forms.items():
                if key not in hits and any(variant in spelling for variant in variants):
                    hits.add(key)
    return hits


def structure(data: bytes) -> list[str]:
    """Everything in the file that is not a page. An empty list is good."""
    problems: set[str] = set()
    if len(re.findall(rb"startxref", data)) != 1 or len(re.findall(rb"%%EOF", data)) != 1:
        # More than one ending: an earlier version of the file is still inside.
        problems.add("eerdere versie")
    reader = PdfReader(io.BytesIO(data))
    trailer = reader.trailer
    if "/Prev" in trailer:
        problems.add("eerdere versie")
    if "/Encrypt" in trailer:
        problems.add("/Encrypt")
    problems.update(key for key in trailer["/Root"].keys() if key not in CATALOG_KEYS)
    info = trailer.get("/Info")
    if info is not None:
        problems.update(f"/Info{key}" for key in info.get_object().keys() if key not in INFO_KEYS)

    def walk(item):
        stack = [item]
        while stack:
            current = stack.pop()
            if isinstance(current, DictionaryObject):
                for key, value in current.items():
                    if key in FORBIDDEN_KEYS:
                        problems.add(str(key))
                    if key in ("/Type", "/S") and isinstance(value, str) and (value in FORBIDDEN_TYPES or value == "/JavaScript"):
                        problems.add(str(value))
                    if not isinstance(value, IndirectObject):
                        stack.append(value)
            elif isinstance(current, ArrayObject):
                stack.extend(value for value in current if not isinstance(value, IndirectObject))

    for number in range(1, int(trailer["/Size"])):
        try:
            item = reader.get_object(number)
        except Exception:  # noqa: BLE001 - an unreadable object is a finding, not a crash
            problems.add("onleesbaar object")
            continue
        if item is not None:
            walk(item)
    return sorted(problems)


def run(source: bytes, result: bytes, redactions: dict[int, list[dict]], *, allowed: dict[int, list] | None = None, style: str = "zwart",
        labels: bool = True, max_pages: int, reader=None, language: str | None = None, ocr_pages: int = 0, found: Values | None = None) -> dict:
    """Check the finished file. Returns the report; report["ok"] decides whether the file may leave."""
    allowed = allowed or {}
    found = found or values(source, redactions, max_pages, reader)
    needles, skipped = found.needles, found.skipped
    under = 0
    remaining: list[dict] = []
    counts = {"tekst": 0, "ocr": 0, "elders": 0, "onder": 0}
    explained: set[str] = set()
    flat_wrong: list[int] = []
    bars = bars_wrong = 0
    bar_pages: list[int] = []
    read_pages = unread = 0

    def weigh(index: int, content: pdfwork.PageText, way: str):
        bars_here = [rect for item in redactions.get(index, []) for rect in item["rects"]]
        for needle, first, last in occurrences(content, needles):
            boxes = [box for box in content.boxes[first:last + 1] if box]
            if not boxes:
                continue
            explained.add(needle)
            if any(_inside(box, bars_here) for box in boxes):
                # Readable where a bar should be: the redaction itself failed.
                counts["onder"] += 1
                continue
            if all(_inside(box, allowed.get(index, []), 0.004) for box in boxes):
                counts["elders"] += 1
                continue
            rects = _rects_of(content, first, last)
            # The same place read twice, once as text and once by OCR, counts once.
            if any(item["page"] == index and _inside(boxes[0], item["rects"], 0.01) for item in remaining):
                continue
            counts[way] += 1
            if rects and len(remaining) < MAX_REMAINING:
                remaining.append({"page": index, "rects": rects, "text": needles[needle]})

    with pdfwork.LOCK:
        document = pdfwork.open_document(result, max_pages)
        try:
            pages = len(document)
            for index in range(pages):
                page = document[index]
                content = pdfwork.read_page(page)
                items = redactions.get(index, [])
                weigh(index, content, "tekst")
                if items:
                    # No character at all may be left under a bar, whatever it spells.
                    rects = [rect for item in items for rect in item["rects"]]
                    under += sum(1 for box in content.boxes if box and pdfwork._intersects(pdfwork._shrink(box), rects))
                    if not _flat(page):
                        flat_wrong.append(index + 1)
                    total, wrong = _bars(page, items, style, labels)
                    bars += total
                    bars_wrong += wrong
                    if wrong:
                        bar_pages.append(index + 1)
                if language and needles and (items or not any(content.boxes)):
                    if read_pages < ocr_pages:
                        read_pages += 1
                        weigh(index, _read_picture(page, content, language), "ocr")
                    else:
                        unread += 1
                page.close()
        finally:
            document.close()

    # A value that is readable on a page is in the bytes too; that place is already weighed.
    byte_hits = in_bytes(result, needles) - explained
    problems = structure(result)
    checks = [
        {"id": "tekst", "ok": counts["tekst"] == 0 and counts["onder"] == 0 and under == 0, "found": counts["tekst"], "underBars": max(under, counts["onder"]), "searched": len(needles), "skipped": skipped, "allowed": counts["elders"]},
        {"id": "ocr", "ok": counts["ocr"] == 0, "found": counts["ocr"], "pages": read_pages, "notRead": unread, "available": bool(language)},
        {"id": "bytes", "ok": not byte_hits, "found": len(byte_hits)},
        {"id": "structuur", "ok": not problems, "problems": problems[:20]},
        {"id": "pixels", "ok": bars_wrong == 0 and not flat_wrong, "bars": bars, "wrong": bars_wrong, "pages": sorted(set(bar_pages + flat_wrong))[:50]},
    ]
    return {
        "ok": all(check["ok"] for check in checks), "pages": pages, "redactedPages": len([1 for items in redactions.values() if items]),
        "textUnderBars": under, "checks": checks, "remaining": remaining,
    }

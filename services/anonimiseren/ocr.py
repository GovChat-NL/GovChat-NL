"""Text recognition (OCR) for scanned pages, fully local.

A page without a text layer is rendered and read by Tesseract, which runs as
a separate program in the same container. The result has the same shape as
the text of an ordinary page (pdfwork.PageText), so detection, searching and
redaction work alike. Recognised text is a reading aid and is never complete:
the app says so on every page that was read this way.
"""
from __future__ import annotations

import csv
import hashlib
import io
import os
import re
import shutil
import subprocess
import threading
from collections import OrderedDict

from PIL import Image

import pdfwork

DPI = 300
TIMEOUT = int(os.environ.get("ANONIMISEREN_SERVICE_OCR_TIMEOUT", "90"))
_LANGUAGE = re.compile(r"[a-z]{3}(?:_[a-z]+)?")
# Words Tesseract is this unsure about are usually specks and stamps.
MIN_CONFIDENCE = 20
_CACHE_PAGES = 400
_cache: OrderedDict = OrderedDict()
_cache_lock = threading.Lock()
_available: dict | None = None


def available() -> dict:
    """Whether Tesseract is installed, and with which languages."""
    global _available
    if _available is None:
        languages: list[str] = []
        program = shutil.which("tesseract")
        if program:
            try:
                listing = subprocess.run([program, "--list-langs"], capture_output=True, text=True, timeout=20, check=False)
                languages = sorted(line.strip() for line in (listing.stdout + listing.stderr).splitlines()[1:] if _LANGUAGE.fullmatch(line.strip()) and line.strip() != "osd")
            except (OSError, subprocess.SubprocessError):
                languages = []
        _available = {"ocr": bool(languages), "languages": languages}
    return _available


def languages(wanted) -> str:
    """The installed languages among `wanted` ("nld+eng"), in that order."""
    installed = available()["languages"]
    chosen = [name for name in str(wanted or "").split("+") if name in installed]
    if not chosen:
        chosen = [name for name in ("nld", "eng") if name in installed] or installed[:1]
    return "+".join(dict.fromkeys(chosen))


def key(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _recognise(image: Image.Image, language: str) -> list[dict]:
    buffer = io.BytesIO()
    image.convert("L").save(buffer, format="PNG")
    try:
        result = subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", language, "--dpi", str(DPI), "--psm", "3", "tsv"],
            input=buffer.getvalue(), capture_output=True, timeout=TIMEOUT, check=False,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        )
    except (OSError, subprocess.SubprocessError):
        raise pdfwork.PdfError("OCR_FAILED") from None
    if result.returncode != 0:
        raise pdfwork.PdfError("OCR_FAILED")
    words = []
    rows = csv.reader(io.StringIO(result.stdout.decode("utf-8", "replace")), delimiter="\t", quoting=csv.QUOTE_NONE)
    for row in rows:
        if len(row) < 12 or row[0] != "5":
            continue
        text = row[11].strip()
        try:
            confidence = float(row[10])
            left, top, width, height = (int(value) for value in row[6:10])
        except ValueError:
            continue
        if not text or confidence < MIN_CONFIDENCE or width <= 0 or height <= 0:
            continue
        words.append({"line": (row[2], row[3], row[4]), "text": text, "box": (left, top, left + width, top + height), "confidence": confidence})
    return words


def _score(words: list[dict]) -> float:
    """How much readable text a reading holds: sure words of some length count."""
    return sum(word["confidence"] for word in words if len(word["text"]) > 2 and any(char.isalpha() for char in word["text"]))


def _upright(image: Image.Image, language: str) -> list[dict]:
    """The words on the page, with boxes in the page as it is shown. A sheet
    that was scanned sideways or upside down reads badly; then the other three
    directions are tried and the best reading wins."""
    best = _recognise(image, language)
    letters = sum(len(word["text"]) for word in best)
    if letters >= 40 and _score(best) / max(1, len(best)) >= 55:
        return best
    width, height = image.size
    top = _score(best)
    for turn in (90, 270, 180):
        words = _recognise(image.rotate(turn, expand=True), language)
        if _score(words) <= top * 1.3 + 100:
            continue
        top = _score(words)
        best = []
        for word in words:
            x0, y0, x1, y1 = word["box"]
            # Back to the page as shown: Image.rotate turns counter-clockwise.
            if turn == 90:
                box = (width - y1, x0, width - y0, x1)
            elif turn == 270:
                box = (y0, height - x1, y1, height - x0)
            else:
                box = (width - x1, height - y1, width - x0, height - y0)
            best.append({**word, "box": box, "turned": turn})
    return best


def _width(char: str) -> float:
    if char in ".,;:!'|`":
        return 0.3
    if char in "iljtfI1()[]-\"/":
        return 0.55
    if char in "mwMW@%":
        return 1.5
    return 1.25 if char.isupper() else 1.0


def read(page, content: pdfwork.PageText, language: str) -> pdfwork.PageText:
    """The text Tesseract reads on a rendered page. Call with pdfwork.LOCK held;
    the lock is released while Tesseract runs."""
    image = pdfwork.render_page(page, max(200, int(content.width / 72 * DPI)))
    pdfwork.LOCK.release()
    try:
        words = _upright(image, language)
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
        # Tesseract gives a box per word. The characters share it along the
        # reading direction, by their usual width: a comma takes less room than an m.
        shares = [_width(char) for char in word["text"]]
        total, before = sum(shares), 0.0
        turned = word.get("turned", 0)
        for char, share in zip(word["text"], shares):
            chars.append(char)
            start, stop = before / total, (before + share) / total
            before += share
            if turned in (180, 270):
                start, stop = 1 - stop, 1 - start
            # Turned a quarter to the right the text reads downwards, to the left upwards.
            box = (x0, y0 + start * (y1 - y0), x1, y0 + stop * (y1 - y0)) if turned in (90, 270) else (x0 + start * (x1 - x0), y0, x0 + stop * (x1 - x0), y1)
            boxes.append((max(0.0, box[0] / width), max(0.0, box[1] / height), min(1.0, box[2] / width), min(1.0, box[3] / height)))
    return pdfwork.PageText(content.width, content.height, "".join(chars), boxes)


def cached(document_key: str, index: int, language: str, page, content: pdfwork.PageText) -> pdfwork.PageText:
    """`read`, remembered for the calls that follow on the same document
    (search, the second check, the redacted PDF)."""
    name = (document_key, index, language)
    with _cache_lock:
        if name in _cache:
            _cache.move_to_end(name)
            return _cache[name]
    result = read(page, content, language)
    with _cache_lock:
        _cache[name] = result
        while len(_cache) > _CACHE_PAGES:
            _cache.popitem(last=False)
    return result

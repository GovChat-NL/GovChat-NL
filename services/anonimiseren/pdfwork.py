"""PDF handling for the anonymisation service: text with positions, page
images and the redacted output.

Redaction never edits the original content stream. A page with redactions is
rendered to an image, the bars are painted into the pixels and the page is
rebuilt from that image, so nothing can remain underneath a bar. Words that
were not redacted are added back as an invisible text layer, which keeps the
page searchable and readable for screen readers.
"""
from __future__ import annotations

import ctypes
import io
import re
import threading
from dataclasses import dataclass

import pypdfium2 as pdfium
import pypdfium2.raw as raw
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject, NameObject, NumberObject, StreamObject
from reportlab.pdfgen import canvas

# pdfium is not thread-safe; every call into it holds this lock.
LOCK = threading.Lock()
MAX_RENDER_PIXELS = 40_000_000
INK_CONTRAST = 12
CHECK_WIDTH = 900


class PdfError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass
class PageText:
    width: float
    height: float
    text: str
    # One box per character of `text`, as page fractions (x0, y0, x1, y1) with
    # the origin top-left in display orientation; None for spaces and breaks.
    boxes: list


def open_document(data: bytes, max_pages: int) -> pdfium.PdfDocument:
    if not data.strip():
        raise PdfError("EMPTY_DOCUMENT")
    # The header may follow a little leading junk (PDF 1.7, annex H.3).
    if b"%PDF-" not in data[:1024]:
        raise PdfError("UNSUPPORTED_FORMAT")
    try:
        document = pdfium.PdfDocument(data)
    except pdfium.PdfiumError as error:
        raise PdfError("ENCRYPTED_DOCUMENT" if "password" in str(error).lower() else "UNREADABLE_DOCUMENT") from None
    count = len(document)
    if count < 1:
        raise PdfError("EMPTY_DOCUMENT")
    if count > max_pages:
        raise PdfError("TOO_MANY_PAGES")
    return document


def flattened(data: bytes, max_pages: int) -> tuple[bytes, int]:
    """The document with filled-in form fields and visible notes made part of the page.

    A reader shows what is typed in a form field, a stamp or a text box, but it
    is not page content: it has no text to search and it would not come along
    in the result. Returns the new document and the number of pages changed;
    the same bytes and 0 when there is nothing of the kind. Links and the
    pop-up text of notes are left alone (and are dropped later).
    """
    with LOCK:
        document = open_document(data, max_pages)
        try:
            marked = []
            for index in range(len(document)):
                page = document[index]
                for at in range(raw.FPDFPage_GetAnnotCount(page.raw)):
                    annotation = raw.FPDFPage_GetAnnot(page.raw, at)
                    kind = raw.FPDFAnnot_GetSubtype(annotation)
                    raw.FPDFPage_CloseAnnot(annotation)
                    if kind not in (raw.FPDF_ANNOT_LINK, raw.FPDF_ANNOT_POPUP):
                        marked.append(index)
                        break
                page.close()
            if not marked:
                return data, 0
            document.init_forms()
            changed = 0
            for index in marked:
                page = document[index]
                if raw.FPDFPage_Flatten(page.raw, raw.FLAT_NORMALDISPLAY) == raw.FLATTEN_SUCCESS:
                    changed += 1
                page.close()
            if not changed:
                return data, 0
            output = io.BytesIO()
            document.save(output)
            return output.getvalue(), changed
        finally:
            document.close()


def _display_size(page) -> tuple[float, float]:
    return float(raw.FPDF_GetPageWidthF(page.raw)), float(raw.FPDF_GetPageHeightF(page.raw))


def read_page(page) -> PageText:
    width, height = _display_size(page)
    textpage = page.get_textpage()
    count = textpage.count_chars()
    chars, boxes = [], []
    x, y = ctypes.c_double(), ctypes.c_double()
    scale = 100000
    dx, dy = ctypes.c_int(), ctypes.c_int()

    def device(px, py):
        raw.FPDF_PageToDevice(page.raw, 0, 0, scale, scale, 0, px, py, dx, dy)
        return dx.value / scale, dy.value / scale

    for index in range(count):
        code = raw.FPDFText_GetUnicode(textpage.raw, index)
        char = chr(code) if 0 < code < 0x110000 and not 0xD800 <= code <= 0xDFFF else " "
        # Line breaks keep their position in the string, so offsets stay equal.
        if char in "\r\n\x02￾￿" or char.isspace():
            # pdfium marks a word that is broken with a hyphen at the end of a line with \x02.
            chars.append("\n" if char == "\n" else "\u00ad" if char == "\x02" else " ")
            boxes.append(None)
            continue
        left, bottom, right, top = textpage.get_charbox(index)
        (ax, ay), (bx, by) = device(left, top), device(right, bottom)
        x0, x1, y0, y1 = min(ax, bx), max(ax, bx), min(ay, by), max(ay, by)
        chars.append(char)
        boxes.append((x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None)
    return PageText(width, height, "".join(chars), boxes)


def image_share(page) -> float:
    """The part of the page that is covered by pictures (0 to 1, roughly)."""
    width, height = _display_size(page)
    area = 0.0
    try:
        for item in page.get_objects(filter=(raw.FPDF_PAGEOBJ_IMAGE,), max_depth=3):
            left, bottom, right, top = item.get_bounds()
            area += max(0.0, right - left) * max(0.0, top - bottom)
    except pdfium.PdfiumError:
        return 0.0
    return min(1.0, area / (width * height)) if width > 0 and height > 0 else 0.0


def merged(page: PageText, extra: PageText) -> PageText:
    """`page` with the words of `extra` that lie where `page` has no text
    (words that OCR found inside pictures), added at the end of the text."""
    own = [box for box in page.boxes if box]
    chars, boxes = [], []
    for match in re.finditer(r"\S+", extra.text):
        word = [box for box in extra.boxes[match.start():match.end()] if box]
        if not word:
            continue
        x0, y0, x1, y1 = min(b[0] for b in word), min(b[1] for b in word), max(b[2] for b in word), max(b[3] for b in word)
        if any(x0 < b[2] and x1 > b[0] and y0 < b[3] and y1 > b[1] for b in own):
            continue
        previous = extra.text[:match.start()]
        chars.append("\n" if not chars or previous.rstrip(" ").endswith("\n") else " ")
        boxes.append(None)
        chars.extend(match.group())
        boxes.extend(extra.boxes[match.start():match.end()])
    if not any(boxes):
        return page
    return PageText(page.width, page.height, page.text + "".join(chars), page.boxes + boxes)


def span_rects(page: PageText, start: int, end: int) -> list[list[float]]:
    """Rectangles (x, y, w, h as page fractions) that cover text[start:end]."""
    rects = []
    for box in page.boxes[start:end]:
        # Text that runs off the page is not visible; a bar is only drawn on the page.
        if not box or box[0] >= 1 or box[1] >= 1 or box[2] <= 0 or box[3] <= 0:
            continue
        box = (max(0.0, box[0]), max(0.0, box[1]), min(1.0, box[2]), min(1.0, box[3]))
        if rects:
            last = rects[-1]
            overlap_y = min(last[3], box[3]) - max(last[1], box[1])
            overlap_x = min(last[2], box[2]) - max(last[0], box[0])
            same_line = overlap_y > 0.5 * min(last[3] - last[1], box[3] - box[1]) and box[0] >= last[0] - 0.002
            same_column = overlap_x > 0.5 * min(last[2] - last[0], box[2] - box[0]) and min(abs(box[1] - last[3]), abs(last[1] - box[3])) < 0.02 and not overlap_y > 0
            if same_line or same_column:
                rects[-1] = (min(last[0], box[0]), min(last[1], box[1]), max(last[2], box[2]), max(last[3], box[3]))
                continue
        rects.append(box)
    # A small margin so ascenders, descenders and anti-aliasing are covered.
    pad_x, pad_y = 0.0015, 0.0012
    result = []
    for x0, y0, x1, y1 in rects:
        x0, y0, x1, y1 = max(0, x0 - pad_x), max(0, y0 - pad_y), min(1, x1 + pad_x), min(1, y1 + pad_y)
        result.append([round(x0, 5), round(y0, 5), round(x1 - x0, 5), round(y1 - y0, 5)])
    return result


def find_text(page: PageText, needle: str, whole_words: bool = True):
    """All places where `needle` occurs on the page, ignoring case and the
    exact whitespace. Yields (start, end)."""
    parts = [re.escape(part) for part in needle.split()]
    if not parts:
        return
    pattern = r"\s+".join(parts)
    if whole_words:
        pattern = (r"(?<!\w)" if needle[:1].isalnum() else "") + pattern + (r"(?!\w)" if needle[-1:].isalnum() else "")
    for match in re.finditer(pattern, page.text, re.IGNORECASE):
        yield match.start(), match.end()


# Ready-made searches for things that are written in many ways.
_MONTHS = "januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december"
PRESETS = {
    "bedrag": re.compile(r"(?:€|EUR)\s?\d{1,3}(?:[.\s]?\d{3})*(?:,\d{2}|,-)?(?!\d)|(?<![\w.,])\d{1,3}(?:\.?\d{3})*(?:,\d{2})?\s?(?:euro|EUR)\b", re.IGNORECASE),
    "datum": re.compile(rf"(?<![\w-])\d{{1,2}}[-/.]\d{{1,2}}[-/.](?:\d{{4}}|\d{{2}})(?![\w-])|(?<!\w)\d{{1,2}}\s(?:{_MONTHS})\s\d{{4}}(?!\w)", re.IGNORECASE),
    "nummer": re.compile(r"(?<![\w.,-])\d(?:[ .-]?\d){5,19}(?![\w-])"),
}
_PATTERN_SIGNS = {"#": r"\d", "@": r"[^\W\d_]", "*": r"\S{1,40}?"}


def pattern_regex(pattern: str):
    """A search pattern as the reviewer types it: # is a digit, @ a letter and
    * a piece of a word; everything else stands for itself. "Z-####-######"
    finds case numbers. Returns None when the pattern says too little."""
    pattern = " ".join(pattern.split())
    fixed = sum(1 for char in pattern if char in "#@" or char.isalnum())
    if not 2 <= len(pattern) <= 80 or fixed < 2 or not any(char in pattern for char in "#@*"):
        return None
    parts = [r"\s+" if char == " " else _PATTERN_SIGNS.get(char) or re.escape(char) for char in pattern]
    edge = lambda char: char.isalnum() or char in "#@*"  # noqa: E731
    return re.compile((r"(?<!\w)" if edge(pattern[0]) else "") + "".join(parts) + (r"(?!\w)" if edge(pattern[-1]) else ""), re.IGNORECASE)


def find_regex(page: PageText, regex):
    """All places on the page that fit. Yields (start, end)."""
    for match in regex.finditer(page.text):
        if match.end() > match.start():
            yield match.start(), match.end()


def legend_page(rows: list[dict], width: float, height: float) -> bytes:
    """A closing page that explains the codes in the bars: one line per legal
    ground that was used, with the number of redacted passages."""
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=(width, height), pageCompression=1)
    left, top = min(72.0, width * 0.12), height - min(72.0, height * 0.1)
    sheet.setFont("Helvetica-Bold", 15)
    sheet.drawString(left, top, "Legenda bij de gelakte passages")
    sheet.setFont("Helvetica", 10)
    sheet.drawString(left, top - 20, "In dit document zijn passages onleesbaar gemaakt. De code in een gelakt vlak verwijst naar de grond hieronder.")
    y = top - 52
    sheet.setFont("Helvetica-Bold", 10)
    for x, title in ((left, "Code"), (left + 90, "Grond"), (width - left - 40, "Aantal")):
        sheet.drawString(x, y, title)
    sheet.line(left, y - 5, width - left, y - 5)
    sheet.setFont("Helvetica", 10)
    room = width - 2 * left - 150
    for row in rows:
        words, lines, line = row["text"].split(), [], ""
        for word in words:
            if line and sheet.stringWidth(f"{line} {word}", "Helvetica", 10) > room:
                lines.append(line)
                line = word
            else:
                line = f"{line} {word}".strip()
        lines.append(line)
        y -= 20
        if y - 14 * len(lines) < 60:
            break
        sheet.drawString(left, y, row["code"])
        sheet.drawRightString(width - left, y, str(row["count"]))
        for number, text in enumerate(lines):
            sheet.drawString(left + 90, y - 14 * number, text)
        y -= 14 * (len(lines) - 1)
    sheet.showPage()
    sheet.save()
    return buffer.getvalue()


def render_page(page, width_px: int) -> Image.Image:
    width, height = _display_size(page)
    scale = width_px / width
    if width_px * height * scale > MAX_RENDER_PIXELS:
        # A very large sheet (a map, a drawing) is rendered less sharp rather than refused.
        width_px = max(1, int((MAX_RENDER_PIXELS * width / height) ** 0.5))
        scale = width_px / width
    return page.render(scale=scale, may_draw_forms=True).to_pil().convert("RGB")


def _font(size: int):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow without a scalable default font
        return ImageFont.load_default()


def _paint(image: Image.Image, rects, label: str, style: str) -> None:
    draw = ImageDraw.Draw(image)
    width, height = image.size
    fill, ink = ((255, 255, 255), (0, 0, 0)) if style == "wit" else ((0, 0, 0), (255, 255, 255))
    for x, y, w, h in rects:
        box = [int(x * width), int(y * height), int((x + w) * width) + 1, int((y + h) * height) + 1]
        draw.rectangle(box, fill=fill, outline=(0, 0, 0), width=max(1, width // 900))
        if not label:
            continue
        box_w, box_h = box[2] - box[0], box[3] - box[1]
        size = max(6, min(int(box_h * 0.72), width // 60))
        font = _font(size)
        text_w = draw.textlength(label, font=font)
        # The legal ground is printed inside the bar when it fits.
        if text_w + 4 <= box_w and size + 2 <= box_h:
            draw.text((box[0] + (box_w - text_w) / 2, box[1] + (box_h - size) / 2 - size * 0.12), label, fill=ink, font=font)


REVIEW_NOTICE = "CONTROLE-EXEMPLAAR - bevat ongelakte gegevens - niet openbaar maken"
_REVIEW_STYLES = {
    # state: (fill with alpha or None, outline, ink)
    "lakken": ((255, 214, 10, 110), (120, 80, 0), (60, 40, 0)),
    "niet": (None, (0, 110, 70), (0, 90, 60)),
    "open": (None, (190, 30, 30), (160, 20, 20)),
}


def _mark(image: Image.Image, rects, label: str, state: str) -> None:
    """A passage in the copy for a second reader: shown, not removed."""
    draw = ImageDraw.Draw(image, "RGBA")
    width, height = image.size
    fill, outline, ink = _REVIEW_STYLES[state]
    line = max(2, width // 600)
    size = max(7, width // 110)
    font = _font(size)
    for index, (x, y, w, h) in enumerate(rects):
        box = [int(x * width), int(y * height), int((x + w) * width) + 1, int((y + h) * height) + 1]
        draw.rectangle(box, fill=fill, outline=outline, width=line)
        if label and index == 0:
            # The ground or the decision, in the margin above the passage so that the text stays readable.
            text_w = draw.textlength(label, font=font)
            left = max(0, min(box[0], width - int(text_w) - 6))
            top = max(0, box[1] - size - 4)
            draw.rectangle([left, top, left + text_w + 6, top + size + 3], fill=(255, 255, 255, 235))
            draw.text((left + 3, top), label, fill=ink, font=font)


def review_copy(data: bytes, marks: dict[int, list[dict]], *, dpi: int, max_pages: int) -> bytes:
    """A copy for a second reader: every page as it is, with the passages that
    will be redacted marked in yellow with their ground and the other decisions
    outlined. Nothing is removed, so every page says that it is not for publication."""
    pages = []
    with LOCK:
        document = open_document(data, max_pages)
        try:
            for index in range(len(document)):
                page = document[index]
                content = read_page(page)
                image = render_page(page, max(200, int(content.width / 72 * dpi)))
                for item in marks.get(index, []):
                    _mark(image, item["rects"], item.get("label", ""), item["state"])
                draw = ImageDraw.Draw(image, "RGBA")
                size = max(9, image.size[0] // 75)
                font = _font(size)
                band = size + 10
                draw.rectangle([0, 0, image.size[0], band], fill=(190, 30, 30, 235))
                draw.text(((image.size[0] - draw.textlength(REVIEW_NOTICE, font=font)) / 2, 4), REVIEW_NOTICE, fill=(255, 255, 255), font=font)
                pages.append(_image_page(image, content, [], False))
                page.close()
        finally:
            document.close()
    writer = PdfWriter()
    for page in pages:
        writer.add_page(PdfReader(io.BytesIO(page)).pages[0])
    writer.add_metadata({"/Producer": "GovChat-NL Anonimiseren", "/Title": REVIEW_NOTICE})
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def _intersects(box, rects) -> bool:
    x0, y0, x1, y1 = box
    return any(x0 < x + w and x1 > x and y0 < y + h and y1 > y for x, y, w, h in rects)


def hidden_words(page: PageText, image: Image.Image) -> list[tuple[int, int]]:
    """Words a reader of the page does not see: outside the page, in the
    colour of the background, or under a filled shape. `image` is the page as
    rendered, before any bar is painted. Returns (start, end) in page.text."""
    gray = image.convert("L")
    width, height = gray.size
    hidden = []
    for match in re.finditer(r"\S+", page.text):
        boxes = [box for box in page.boxes[match.start():match.end()] if box]
        if not boxes or not any(char.isalnum() for char in match.group()):
            continue
        x0, y0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
        x1, y1 = max(b[2] for b in boxes), max(b[3] for b in boxes)
        if x0 >= 1 or y0 >= 1 or x1 <= 0 or y1 <= 0:
            hidden.append((match.start(), match.end()))
            continue
        left, top = max(0, int(x0 * width)), max(0, int(y0 * height))
        right, bottom = min(width, max(left + 1, int(x1 * width + 0.999))), min(height, max(top + 1, int(y1 * height + 0.999)))
        low, high = gray.crop((left, top, right, bottom)).getextrema()
        # Ink on paper gives contrast inside the box of a word; faint text still does.
        if high - low <= INK_CONTRAST:
            hidden.append((match.start(), match.end()))
    return hidden


def _words(page: PageText, rects, hidden=()):
    """Visible words outside every redaction, with their box, for the text layer."""
    skip = {start for start, _ in hidden}
    for match in re.finditer(r"\S+", page.text):
        boxes = [box for box in page.boxes[match.start():match.end()] if box]
        if not boxes or match.start() in skip or any(_intersects(box, rects) for box in boxes):
            continue
        x0, y0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
        x1, y1 = max(b[2] for b in boxes), max(b[3] for b in boxes)
        yield match.group(), (x0, y0, x1, y1)


_GREY_STEPS = bytes(min(15, (value + 8) // 17) for value in range(256))


def _sixteen_greys(image: Image.Image) -> StreamObject:
    """The picture as a PDF image in sixteen shades of grey, four bits a pixel.

    A page of black text on white needs no more, and it makes the file about a
    third smaller. The compressed rows of a PNG are what a PDF expects too, so
    they go in as they are."""
    width, height = image.size
    reduced = Image.frombytes("P", (width, height), image.convert("L").point(_GREY_STEPS).tobytes())
    reduced.putpalette([shade for step in range(16) for shade in (step * 17,) * 3])
    encoded = io.BytesIO()
    reduced.save(encoded, format="PNG", bits=4)
    data, rows, at = encoded.getvalue(), bytearray(), 8
    while at < len(data):
        length, kind = int.from_bytes(data[at:at + 4], "big"), data[at + 4:at + 8]
        if kind == b"IDAT":
            rows += data[at + 8:at + 8 + length]
        at += 12 + length
    stream = StreamObject()
    stream._data = bytes(rows)
    stream.update({
        NameObject("/Type"): NameObject("/XObject"), NameObject("/Subtype"): NameObject("/Image"),
        NameObject("/Width"): NumberObject(width), NameObject("/Height"): NumberObject(height),
        NameObject("/BitsPerComponent"): NumberObject(4),
        # Four bits of grey run from black to white in sixteen even steps: exactly the shades chosen above.
        NameObject("/ColorSpace"): NameObject("/DeviceGray"),
        NameObject("/Filter"): NameObject("/FlateDecode"),
        NameObject("/DecodeParms"): DictionaryObject({NameObject("/Predictor"): NumberObject(15), NameObject("/Colors"): NumberObject(1), NameObject("/BitsPerComponent"): NumberObject(4), NameObject("/Columns"): NumberObject(width)}),
    })
    return stream


def _image_page(image: Image.Image, page: PageText, rects, grayscale: bool, hidden=(), compact: bool = False) -> bytes:
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=(page.width, page.height), pageCompression=1)
    picture = io.BytesIO()
    # With `compact` the real picture is put in afterwards; reportlab only reserves its place.
    (Image.new("L", (1, 1), 255) if compact else image.convert("L") if grayscale else image).save(picture, format="PNG")
    picture.seek(0)
    from reportlab.lib.utils import ImageReader
    sheet.drawImage(ImageReader(picture), 0, 0, width=page.width, height=page.height)
    for word, (x0, y0, x1, y1) in _words(page, rects, hidden):
        w, h = (x1 - x0) * page.width, (y1 - y0) * page.height
        # Upright text only; a rotated word would get a misleading position.
        if h <= 0 or w <= 0 or (len(word) > 1 and h > 2.5 * w):
            continue
        try:
            word.encode("cp1252")
        except UnicodeEncodeError:
            continue
        size = max(1.0, h * 0.85)
        text = sheet.beginText(x0 * page.width, page.height - y1 * page.height + h * 0.18)
        text.setFont("Helvetica", size)
        text.setTextRenderMode(3)  # invisible: the image is what the reader sees
        natural = sheet.stringWidth(word, "Helvetica", size)
        if natural > 0:
            text.setHorizScale(100 * w / natural)
        text.textOut(word + " ")
        sheet.drawText(text)
    sheet.showPage()
    sheet.save()
    if not compact:
        return buffer.getvalue()
    writer = PdfWriter()
    sheet_page = writer.add_page(PdfReader(io.BytesIO(buffer.getvalue())).pages[0])
    pictures = sheet_page["/Resources"]["/XObject"]
    pictures[NameObject(next(iter(pictures)))] = writer._add_object(_sixteen_greys(image))
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


# Notes, form fields, thumbnails, private data of the program that made the
# file and links to layers or to the document structure can hold personal data.
_EXTRAS = ("/Annots", "/Metadata", "/PieceInfo", "/Thumb", "/AA", "/OC", "/B", "/AF", "/StructParents", "/StructParent", "/LastModified")


def _strip(page) -> None:
    """Remove from a page that is copied unchanged, and from everything it
    uses (pictures, fonts, nested drawings), all that is not needed to show it."""
    seen, stack = set(), [page]
    while stack:
        item = stack.pop()
        if isinstance(item, IndirectObject):
            if (item.idnum, item.generation) in seen:
                continue
            seen.add((item.idnum, item.generation))
            item = item.get_object()
        if isinstance(item, DictionaryObject):
            for key in _EXTRAS:
                if key in item:
                    del item[key]
            stack.extend(value for key, value in item.items() if key != "/Parent")
        elif isinstance(item, ArrayObject):
            stack.extend(item)


def redact(data: bytes, redactions: dict[int, list[dict]], *, mode: str, dpi: int, style: str, labels: bool, max_pages: int, reader=None, watch=None, legend=None) -> tuple[bytes, dict]:
    """Build the redacted PDF. `redactions` maps a page index to a list of
    {rects, label}. `watch(text of the page, its redactions)` is called for
    every page with redactions, before anything is removed. Returns the PDF
    and a verification report."""
    with LOCK:
        document = open_document(data, max_pages)
        original = PdfReader(io.BytesIO(data))
        # Layers that can be switched off would all show in a file without layers:
        # such a document is rebuilt page by page, as the reviewer saw it.
        layered = "/OCProperties" in original.trailer["/Root"]
        rebuilt: dict[int, bytes] = {}
        removed = 0
        try:
            for index in range(len(document)):
                items = redactions.get(index, [])
                page = document[index]
                content = read_page(page)
                if not items and mode != "beeld" and not layered:
                    # Text that nobody sees must not travel along in an untouched page.
                    if not any(content.boxes) or not hidden_words(content, render_page(page, CHECK_WIDTH)):
                        page.close()
                        continue
                image = render_page(page, max(200, int(content.width / 72 * dpi)))
                hidden = hidden_words(content, image) if any(content.boxes) else []
                # Typed text without pictures; a scan or a page with a photo keeps all its shades.
                plain = any(content.boxes) and image_share(page) < 0.02
                if reader:
                    # Words that OCR read on a scan or inside a picture, when the caller works that way.
                    content = reader(index, page, content)
                if watch and items:
                    watch(content, items)
                removed += len(hidden)
                rects = [rect for item in items for rect in item["rects"]]
                for item in items:
                    _paint(image, item["rects"], item.get("label", "") if labels else "", style)
                grayscale = not _has_colour(image)
                rebuilt[index] = _image_page(image, content, rects, grayscale, hidden, compact=grayscale and plain)
                page.close()
            total = len(document)
            last = _display_size(document[total - 1]) if legend else None
        finally:
            document.close()
    writer = PdfWriter()
    for index in range(total):
        if index in rebuilt:
            writer.add_page(PdfReader(io.BytesIO(rebuilt[index])).pages[0])
            continue
        page = original.pages[index]
        _strip(page)
        writer.add_page(page)
    if legend:
        writer.add_page(PdfReader(io.BytesIO(legend_page(legend, max(last[0], 300.0), max(last[1], 300.0)))).pages[0])
    # A new document: no author, title, history, bookmarks or attachments.
    writer.add_metadata({"/Producer": "GovChat-NL Anonimiseren"})
    output = io.BytesIO()
    writer.write(output)
    result = output.getvalue()
    report = verify(result, redactions, max_pages)
    report["hiddenWords"] = removed
    return result, report


def _has_colour(image: Image.Image) -> bool:
    small = image.resize((64, 64)).convert("HSV")
    return small.getextrema()[1][1] > 40


def verify(data: bytes, redactions: dict[int, list[dict]], max_pages: int) -> dict:
    """Read the result back: no character may be left under any bar."""
    leaks = 0
    with LOCK:
        document = open_document(data, max_pages)
        try:
            for index, items in redactions.items():
                rects = [rect for item in items for rect in item["rects"]]
                content = read_page(document[index])
                leaks += sum(1 for box in content.boxes if box and _intersects(_shrink(box), rects))
            pages = len(document)
        finally:
            document.close()
    return {"pages": pages, "redactedPages": len([1 for items in redactions.values() if items]), "textUnderBars": leaks, "ok": leaks == 0}


def _shrink(box):
    x0, y0, x1, y1 = box
    mx, my = (x1 - x0) * 0.25, (y1 - y0) * 0.25
    return x0 + mx, y0 + my, x1 - mx, y1 - my

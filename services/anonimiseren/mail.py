"""Turns a saved e-mail (.eml) into a PDF: the header lines, the text of the
message and, behind it, the attachments the service can read.

Nothing is fetched: pictures and style sheets a message points to on the
internet are not loaded. The message says at the top which attachments it had
and which of those are not in the PDF, so that the reader knows what is
missing."""
from __future__ import annotations

import email
import email.policy
import html
import io
import os
import re
from html.parser import HTMLParser

from pypdf import PdfReader, PdfWriter
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

import convert
import office
import pdfwork

MAX_DEPTH = 2          # an e-mail attached to an e-mail attached to an e-mail
MAX_ATTACHMENTS = 100
MAX_TEXT = 2_000_000   # characters of message text
MIN_PICTURE = 32       # smaller pictures are spacers and tracking pixels

_HEADER = re.compile(rb"^[!-9;-~]+:[ \t]?", re.M)
_KNOWN = re.compile(rb"^(from|to|date|subject|received|mime-version|return-path|message-id|content-type|delivered-to|x-[a-z0-9-]+):", re.I | re.M)
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f​-‏‪-‮⁠-⁤﻿]")
_FONT_FOLDERS = ("/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/dejavu", "/usr/share/fonts/TTF")
_fonts: tuple[str, str] | None = None


def recognise(data: bytes) -> bool:
    """A saved e-mail starts with header lines, among them the usual ones."""
    head = data[:16384].lstrip(b"\xef\xbb\xbf\r\n")
    if head[:5].lower() == b"from ":  # an mbox line in front of the message
        head = head.split(b"\n", 1)[-1]
    block = re.split(rb"\r?\n\r?\n", head, maxsplit=1)[0]
    lines = [line for line in block.splitlines() if line and line[:1] not in b" \t"]
    if len(lines) < 2 or not all(_HEADER.match(line) for line in lines):
        return False
    return len(set(match.group(1).lower() for match in _KNOWN.finditer(block))) >= 2


def _font_names() -> tuple[str, str]:
    """DejaVu when it is installed (every European letter); otherwise the
    built-in font, which only knows Western European letters."""
    global _fonts
    if _fonts is None:
        _fonts = ("Helvetica", "Helvetica-Bold")
        for folder in _FONT_FOLDERS:
            regular, bold = os.path.join(folder, "DejaVuSans.ttf"), os.path.join(folder, "DejaVuSans-Bold.ttf")
            if os.path.isfile(regular) and os.path.isfile(bold):
                try:
                    pdfmetrics.registerFont(TTFont("MailText", regular))
                    pdfmetrics.registerFont(TTFont("MailBold", bold))
                    _fonts = ("MailText", "MailBold")
                except Exception:
                    pass
                break
    return _fonts


class _Text(HTMLParser):
    """The readable text of an HTML message. Addresses behind links are kept,
    because a reader of the message can see them too."""
    _BLOCKS = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "table", "blockquote", "hr", "pre", "ul", "ol"}
    _SKIP = {"script", "style", "head", "title", "template"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skipping = 0
        self.link: str | None = None
        self.link_text = ""

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self.skipping += 1
        elif tag in self._BLOCKS:
            self.parts.append("\n")
        elif tag == "td" or tag == "th":
            self.parts.append("  ")
        elif tag == "a":
            self.link, self.link_text = dict(attrs).get("href") or "", ""
        elif tag == "img":
            alt = (dict(attrs).get("alt") or "").strip()
            if alt and not self.skipping:
                self.parts.append(f"[afbeelding: {alt}]")

    def handle_endtag(self, tag):
        if tag in self._SKIP:
            self.skipping = max(0, self.skipping - 1)
        elif tag in self._BLOCKS and tag != "br":
            self.parts.append("\n")
        elif tag == "a" and self.link is not None:
            target = self.link.strip()
            if target.lower().startswith("mailto:"):
                target = target[7:].split("?")[0]
            if target and not target.startswith("#") and target.lower().rstrip("/") not in self.link_text.lower().replace(" ", "") and not self.skipping:
                self.parts.append(f" ({target})")
            self.link = None

    def handle_data(self, data):
        if self.skipping:
            return
        text = re.sub(r"\s+", " ", data)
        self.parts.append(text)
        if self.link is not None:
            self.link_text += text


def html_text(source: str) -> str:
    parser = _Text()
    try:
        parser.feed(source)
        parser.close()
    except Exception:
        return re.sub(r"<[^>]+>", " ", source)
    lines = [line.strip() for line in "".join(parser.parts).split("\n")]
    text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _clean(value) -> str:
    return _CONTROL.sub("", " ".join(str(value or "").split()))


def _when(message) -> str:
    header = message["Date"]
    try:
        moment = header.datetime
        text = moment.strftime("%d-%m-%Y %H:%M")
        offset = moment.strftime("%z")
        return f"{text} ({offset[:3]}:{offset[3:]})" if offset else text
    except Exception:
        # A date the mail program wrote in its own way is shown as it was written.
        raw = next((value for name, value in message.raw_items() if name.lower() == "date"), "")
        return _clean(raw) or _clean(header)


def _content(part) -> bytes:
    try:
        content = part.get_content()
    except Exception:
        content = part.get_payload(decode=True) or b""
    if isinstance(content, str):
        return content.encode("utf-8", "replace")
    if isinstance(content, (bytes, bytearray)):
        return bytes(content)
    try:  # an attached message
        return content.as_bytes()
    except Exception:
        return b""


def _read(data: bytes) -> dict:
    try:
        message = email.message_from_bytes(data, policy=email.policy.default)
    except Exception:
        raise pdfwork.PdfError("UNREADABLE_DOCUMENT") from None
    try:
        body = message.get_body(preferencelist=("plain",)) or message.get_body(preferencelist=("html",))
    except Exception:
        body = None
    text = ""
    if body is not None:
        try:
            text = body.get_content()
        except Exception:
            text = (body.get_payload(decode=True) or b"").decode("utf-8", "replace")
        if body.get_content_type() == "text/html":
            text = html_text(text)
    # The other form of the same text (HTML next to plain) is not an attachment.
    twins = set()
    for part in message.walk():
        if part.get_content_type() == "multipart/alternative" and body is not None and any(child is body for child in part.walk()):
            twins.update(id(child) for child in part.walk() if child.get_content_maintype() == "text")
    attachments = []
    skip: set[int] = set()
    for part in message.walk():
        if id(part) in skip:
            continue
        if part.get_content_type() == "message/rfc822":
            skip.update(id(child) for child in part.walk())
        elif part.is_multipart() or part is body or id(part) in twins:
            continue
        name = _clean(part.get_filename() or "")
        attachments.append({"name": name, "type": part.get_content_type(), "data": _content(part)})
        if len(attachments) > MAX_ATTACHMENTS:
            raise pdfwork.PdfError("TOO_MANY_PAGES")
    return {
        "subject": _clean(message["Subject"]), "from": _clean(message["From"]), "to": _clean(message["To"]), "cc": _clean(message["Cc"]),
        "bcc": _clean(message["Bcc"]), "date": _when(message) if message["Date"] is not None else "", "text": _CONTROL.sub("", str(text))[:MAX_TEXT], "attachments": attachments,
    }


def _paragraph(text: str) -> str:
    return html.escape(text, quote=False).replace("\t", "    ")


def _pages(mail: dict, listing: list[str]) -> bytes:
    """The message itself as PDF pages."""
    regular, bold = _font_names()
    label = ParagraphStyle("label", fontName=bold, fontSize=9.5, leading=13, alignment=TA_LEFT)
    value = ParagraphStyle("value", fontName=regular, fontSize=9.5, leading=13, alignment=TA_LEFT)
    title = ParagraphStyle("title", fontName=bold, fontSize=14, leading=18, spaceAfter=8)
    text = ParagraphStyle("text", fontName=regular, fontSize=10, leading=14, spaceAfter=7, splitLongWords=True)
    rows = [("Van", mail["from"]), ("Aan", mail["to"]), ("Cc", mail["cc"]), ("Bcc", mail["bcc"]), ("Datum", mail["date"])]
    table = [[Paragraph(f"{name}:", label), Paragraph(_paragraph(content), value)] for name, content in rows if content]
    if listing:
        table.append([Paragraph("Bijlagen:", label), Paragraph("<br/>".join(_paragraph(line) for line in listing), value)])
    story = [Paragraph(_paragraph(mail["subject"] or "(geen onderwerp)"), title)]
    if table:
        grid = Table(table, colWidths=[24 * mm, 146 * mm], hAlign="LEFT")
        grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]))
        story.append(grid)
    story += [Spacer(1, 6), HRFlowable(width="100%", thickness=0.6, color="#888888"), Spacer(1, 8)]
    body = mail["text"].replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    if not body.strip():
        story.append(Paragraph("(Dit bericht heeft geen tekst.)", text))
    for block in re.split(r"\n[ \t]*\n", body):
        lines = [line.rstrip() for line in block.split("\n")]
        # Long blocks are cut up so that one paragraph never has to fit on a page.
        for start in range(0, len(lines), 40):
            piece = "<br/>".join(_paragraph(line) for line in lines[start:start + 40])
            if piece.strip():
                story.append(Paragraph(piece, text))
    output = io.BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=18 * mm, title="", author="")
    try:
        document.build(story)
    except Exception:
        raise pdfwork.PdfError("CONVERSION_FAILED") from None
    return output.getvalue()


def _divider(line: str) -> bytes:
    regular, bold = _font_names()
    output = io.BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=18 * mm)
    document.build([Paragraph(_paragraph(line), ParagraphStyle("divider", fontName=bold, fontSize=12, leading=16))])
    return output.getvalue()


def _attachment(item: dict, max_pages: int, depth: int) -> tuple[bytes | None, str]:
    """The attachment as a PDF, or the reason it is not in the document."""
    data = item["data"]
    if item.get("mail") is None and not data.strip():
        return None, "leeg"
    try:
        import msg
        if item.get("mail") is not None or msg.recognise(data):
            if depth >= MAX_DEPTH:
                return None, "e-mail in een e-mail in een e-mail: sla die apart op"
            return build(item.get("mail") or msg.read(data), max_pages, depth + 1), ""
        if data.startswith(b"%PDF-"):
            with pdfwork.LOCK:
                pdfwork.open_document(data, max_pages).close()
            return data, ""
        if convert.is_image(data):
            from PIL import Image
            try:
                with Image.open(io.BytesIO(data), formats=convert.FORMATS) as picture:
                    if max(picture.size) < MIN_PICTURE:
                        return None, "klein beeldje zonder inhoud"
            except pdfwork.PdfError:
                raise
            except Exception:
                return None, "niet te lezen"
            return convert.to_pdf(data, max_pages), ""
        if item["type"] == "message/rfc822" or (item["name"].lower().endswith(".eml") and recognise(data)):
            if depth >= MAX_DEPTH:
                return None, "e-mail in een e-mail in een e-mail: sla die apart op"
            return to_pdf(data, max_pages, depth + 1), ""
        if office.recognise(data):
            if not office.available():
                return None, "Word-documenten kunnen hier niet worden omgezet"
            return office.to_pdf(data, max_pages), ""
    except pdfwork.PdfError as error:
        reasons = {"ENCRYPTED_DOCUMENT": "beveiligd met een wachtwoord", "TOO_MANY_PAGES": "te veel pagina's", "PAGE_TOO_LARGE": "te groot"}
        return None, reasons.get(error.code, "niet te lezen")
    return None, "dit bestandstype leest de app niet"


def to_pdf(data: bytes, max_pages: int, depth: int = 0) -> bytes:
    return build(_read(data), max_pages, depth)


def build(mail: dict, max_pages: int, depth: int = 0) -> bytes:
    """The PDF of a message that has been read: its own pages, then the attachments."""
    converted: list[tuple[str, bytes]] = []
    listing: list[str] = []
    nameless = 0
    for item in mail["attachments"]:
        if not item["name"]:
            nameless += 1
            item["name"] = f"naamloze bijlage {nameless} ({item['type']})"
        pdf, reason = _attachment(item, max_pages, depth)
        if pdf is None and reason == "klein beeldje zonder inhoud":
            continue
        if pdf is None:
            listing.append(f"{item['name']} (niet opgenomen: {reason})")
        else:
            converted.append((item["name"], pdf))
            listing.append(f"{item['name']} (opgenomen als bijlage {len(converted)})")
    writer = PdfWriter()
    try:
        for page in PdfReader(io.BytesIO(_pages(mail, listing))).pages:
            writer.add_page(page)
        for number, (name, pdf) in enumerate(converted, start=1):
            for page in PdfReader(io.BytesIO(_divider(f"Bijlage {number} van {len(converted)}: {name}"))).pages:
                writer.add_page(page)
            for page in PdfReader(io.BytesIO(pdf)).pages:
                writer.add_page(page)
            if len(writer.pages) > max_pages:
                raise pdfwork.PdfError("TOO_MANY_PAGES")
        output = io.BytesIO()
        writer.write(output)
    except pdfwork.PdfError:
        raise
    except Exception:
        raise pdfwork.PdfError("CONVERSION_FAILED") from None
    return output.getvalue()

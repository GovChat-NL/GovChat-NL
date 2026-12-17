"""Reads a message saved from Outlook (.msg) into the same form as a saved
e-mail, so that mail.py can make the PDF.

An Outlook message is a file of folders and streams. Each property of the
message is a stream named after its number: "__substg1.0_0037001F" is the
subject (0037) as text (001F). Small values such as the date sit together in
"__properties_version1.0". Recipients and attachments have folders of their
own."""
from __future__ import annotations

import datetime
import io
import re
import struct

import olefile

import mail
import pdfwork

_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_MARK = "__substg1.0_".encode("utf-16-le")
MAX_STREAM = 60 * 1024 * 1024
_CODEPAGES = {65001: "utf-8", 20127: "ascii", 28591: "latin-1", 28605: "iso8859-15", 1200: "utf-16-le"}


def recognise(data: bytes) -> bool:
    """An Outlook message: the Office container with property streams and a
    message class or subject, and without the stream of a Word document."""
    return data.startswith(_OLE) and _MARK in data and "WordDocument".encode("utf-16-le") not in data


def _codec(page: int | None) -> str:
    if not page:
        return "cp1252"
    name = _CODEPAGES.get(page, f"cp{page}")
    try:
        "".encode(name)
        return name
    except LookupError:
        return "cp1252"


class _Folder:
    """One folder of the file: the message, a recipient, an attachment or an
    attached message."""

    def __init__(self, ole, path: list[str], header: int):
        self.ole, self.path = ole, path
        self.small: dict[int, bytes] = {}
        try:
            raw = self._stream("__properties_version1.0") or b""
        except Exception:
            raw = b""
        for offset in range(header, len(raw) - 15, 16):
            number = struct.unpack_from("<H", raw, offset + 2)[0]
            self.small[number] = raw[offset + 8:offset + 16]
        self.codec = _codec(self.number(0x3FFD) or self.number(0x3FDE))

    def _stream(self, name: str) -> bytes | None:
        target = self.path + [name]
        if not self.ole.exists(target):
            return None
        if self.ole.get_size(target) > MAX_STREAM:
            raise pdfwork.PdfError("UPLOAD_TOO_LARGE")
        with self.ole.openstream(target) as stream:
            return stream.read()

    def number(self, tag: int) -> int | None:
        value = self.small.get(tag)
        return struct.unpack_from("<i", value)[0] if value else None

    def moment(self, tag: int) -> str:
        value = self.small.get(tag)
        if not value:
            return ""
        ticks = struct.unpack("<Q", value)[0]
        if not 0 < ticks < 2 ** 62:
            return ""
        try:
            when = datetime.datetime(1601, 1, 1, tzinfo=datetime.timezone.utc) + datetime.timedelta(microseconds=ticks // 10)
        except OverflowError:
            return ""
        # Outlook stores the moment in world time; a reader expects the Dutch clock.
        try:
            import zoneinfo
            return when.astimezone(zoneinfo.ZoneInfo("Europe/Amsterdam")).strftime("%d-%m-%Y %H:%M (Nederlandse tijd)")
        except Exception:
            return when.strftime("%d-%m-%Y %H:%M (UTC)")

    def text(self, tag: int) -> str:
        wide = self._stream(f"__substg1.0_{tag:04X}001F")
        if wide is not None:
            return wide.decode("utf-16-le", "replace").rstrip("\x00")
        narrow = self._stream(f"__substg1.0_{tag:04X}001E")
        return narrow.decode(self.codec, "replace").rstrip("\x00") if narrow is not None else ""

    def binary(self, tag: int) -> bytes | None:
        return self._stream(f"__substg1.0_{tag:04X}0102")

    def folders(self, prefix: str) -> list[list[str]]:
        depth = len(self.path)
        names = {entry[depth] for entry in self.ole.listdir(streams=True, storages=True) if len(entry) > depth and entry[:depth] == self.path and entry[depth].startswith(prefix)}
        return [self.path + [name] for name in sorted(names)]


def _rtf_unpacked(data: bytes) -> bytes:
    """Outlook stores formatted text compressed (MS-OXRTFCP)."""
    if len(data) < 16:
        return b""
    _, raw_size, kind, _ = struct.unpack_from("<IIII", data)
    if kind == 0x414C454D:  # stored as it is
        return data[16:16 + raw_size]
    if kind != 0x75465A4C:
        return b""
    start = (
        b"{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier"
        b"{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx"
    )
    window = bytearray(4096)
    window[:len(start)] = start
    write = len(start)
    output = bytearray()
    position = 16
    while position < len(data) and len(output) < min(raw_size, MAX_STREAM):
        control = data[position]
        position += 1
        for bit in range(8):
            if position >= len(data):
                break
            if control & (1 << bit):
                if position + 1 >= len(data):
                    return bytes(output)
                word = (data[position] << 8) | data[position + 1]
                position += 2
                offset, length = word >> 4, (word & 0xF) + 2
                if offset == write:
                    return bytes(output)
                for step in range(length):
                    byte = window[(offset + step) % 4096]
                    output.append(byte)
                    window[write] = byte
                    write = (write + 1) % 4096
            else:
                byte = data[position]
                position += 1
                output.append(byte)
                window[write] = byte
                write = (write + 1) % 4096
    return bytes(output)


_RTF_SKIP = re.compile(r"^(fonttbl|colortbl|stylesheet|info|pict|object|themedata|colorschememapping|datastore|latentstyles|generator|xmlnstbl|listtable|listoverridetable|rsidtbl|mmathPr|header|footer)$")
_RTF_BREAK = {"par": "\n", "line": "\n", "tab": "\t", "cell": "\t", "row": "\n", "sect": "\n", "page": "\n", "emdash": "—", "endash": "–", "bullet": "•", "lquote": "‘", "rquote": "’", "ldblquote": "“", "rdblquote": "”"}
_RTF_TOKEN = re.compile(rb"\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|\r|\n|([^\\{}\r\n]+)")


def rtf_text(source: bytes) -> str:
    """The readable text of formatted text. When Outlook wrapped an HTML
    message in it, the HTML comes back and is read as HTML."""
    wrapped = b"\\fromhtml" in source[:400]
    codec = "cp1252"
    page = re.search(rb"\\ansicpg(\d+)", source[:400])
    if page:
        codec = _codec(int(page.group(1)))
    output: list[str] = []
    pending = bytearray()
    stack: list[bool] = []
    ignoring = False
    skip_after_unicode = 0
    html_off = 0

    def flush():
        if pending:
            output.append(pending.decode(codec, "replace"))
            pending.clear()

    for match in _RTF_TOKEN.finditer(source):
        word, argument, hexadecimal, symbol, brace, plain = match.groups()
        if brace == b"{":
            stack.append(ignoring)
        elif brace == b"}":
            flush()
            ignoring = stack.pop() if stack else False
        elif word is not None:
            name = word.decode("ascii")
            if name == "htmlrtf":
                flush()
                html_off = 0 if argument == b"0" else 1
            elif ignoring or (wrapped and html_off):
                continue
            elif _RTF_SKIP.match(name):
                flush()
                ignoring = True
            elif name == "u" and argument is not None:
                flush()
                code = int(argument)
                output.append(chr(code + 65536 if code < 0 else code))
                skip_after_unicode = 1
            elif name in _RTF_BREAK and not wrapped:
                flush()
                output.append(_RTF_BREAK[name])
            elif wrapped and name in ("par", "line"):
                flush()
                output.append("\n")
            elif wrapped and name == "tab":
                flush()
                output.append("\t")
        elif ignoring or (wrapped and html_off):
            continue
        elif hexadecimal is not None:
            if skip_after_unicode:
                skip_after_unicode = 0
            else:
                pending.append(int(hexadecimal, 16))
        elif symbol is not None:
            if symbol == b"*":
                # "{\*\name ...}" is a group a reader may skip, except the HTML Outlook wrapped.
                rest = source[match.end():match.end() + 12]
                if not (wrapped and rest.startswith(b"\\htmltag")) and not rest.startswith(b"\\mhtmltag"):
                    flush()
                    ignoring = True
            elif symbol in b"\\{}":
                pending.extend(symbol)
            elif symbol == b"~":
                pending.extend(b" ")
        elif plain is not None:
            if skip_after_unicode:
                plain, skip_after_unicode = plain[1:], 0
            pending.extend(plain)
    flush()
    text = "".join(output)
    if wrapped:
        return mail.html_text(text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _address(name: str, address: str) -> str:
    name, address = name.strip().strip("'"), address.strip()
    if "@" not in address:
        return name
    return address if not name or name.lower() == address.lower() else f"{name} <{address}>"


def _message(ole, path: list[str], header: int, depth: int = 0) -> dict:
    folder = _Folder(ole, path, header)
    text = folder.text(0x1000)
    if not text.strip():
        page = folder.binary(0x1013)
        if page:
            text = mail.html_text(page.decode(_codec(folder.number(0x3FDE)), "replace"))
        elif folder.text(0x1013).strip():
            text = mail.html_text(folder.text(0x1013))
    if not text.strip():
        packed = folder.binary(0x1009)
        if packed:
            text = rtf_text(_rtf_unpacked(packed))
    lists: dict[int, list[str]] = {1: [], 2: [], 3: []}
    for place in folder.folders("__recip_version1.0_"):
        recipient = _Folder(ole, place, 8)
        address = recipient.text(0x39FE) or recipient.text(0x3003)
        lists.setdefault(recipient.number(0x0C15) or 1, []).append(_address(recipient.text(0x3001), address))
    sender = _address(folder.text(0x0C1A) or folder.text(0x0042), folder.text(0x5D01) or folder.text(0x5D02) or folder.text(0x0C1F) or folder.text(0x0065))
    attachments = []
    for place in folder.folders("__attach_version1.0_"):
        attachment = _Folder(ole, place, 8)
        name = mail._clean(attachment.text(0x3707) or attachment.text(0x3704) or attachment.text(0x3001))
        item = {"name": name, "type": attachment.text(0x370E) or "application/octet-stream", "data": b""}
        embedded = place + ["__substg1.0_3701000D"]
        if ole.exists(embedded) and ole.get_type(embedded) == olefile.STGTY_STORAGE:
            # Deeper than mail.py unpacks, the message is only named in the list.
            item["mail"] = _message(ole, embedded, 24, depth + 1) if depth < mail.MAX_DEPTH else {}
            item["name"] = name or "meegestuurd bericht"
        else:
            item["data"] = attachment.binary(0x3701) or b""
        attachments.append(item)
        if len(attachments) > mail.MAX_ATTACHMENTS:
            raise pdfwork.PdfError("TOO_MANY_PAGES")
    to = "; ".join(filter(None, lists[1])) or folder.text(0x0E04)
    return {
        "subject": mail._clean(folder.text(0x0037)), "from": mail._clean(sender), "to": mail._clean(to), "cc": mail._clean("; ".join(filter(None, lists[2])) or folder.text(0x0E03)),
        "bcc": mail._clean("; ".join(filter(None, lists[3])) or folder.text(0x0E02)), "date": folder.moment(0x0039) or folder.moment(0x0E06) or folder.moment(0x3007),
        "text": mail._CONTROL.sub("", text)[:mail.MAX_TEXT], "attachments": attachments,
    }


def read(data: bytes) -> dict:
    try:
        ole = olefile.OleFileIO(io.BytesIO(data))
    except Exception:
        raise pdfwork.PdfError("UNREADABLE_DOCUMENT") from None
    try:
        # A file that lost its message class or its property list is damaged or
        # is no message; an empty PDF would hide that.
        if not ole.exists("__properties_version1.0") or not any(ole.exists(f"__substg1.0_001A{kind}") for kind in ("001F", "001E")):
            raise pdfwork.PdfError("UNREADABLE_DOCUMENT")
        return _message(ole, [], 32)
    except pdfwork.PdfError:
        raise
    except Exception:
        raise pdfwork.PdfError("UNREADABLE_DOCUMENT") from None
    finally:
        ole.close()


def to_pdf(data: bytes, max_pages: int) -> bytes:
    return mail.build(read(data), max_pages)

"""Turns a Word document into a PDF with LibreOffice, inside this container.

What a reader of the Word file could see must be on the page, so that it is
assessed and can be redacted: comments are printed in the margin and tracked
changes stay visible. LibreOffice starts fresh for every document, with its own
settings folder that is thrown away afterwards, with macros off and without
following links to other files or addresses."""
from __future__ import annotations

import io
import logging
import os
import shutil
import signal
import subprocess
import tempfile
import zipfile

import pdfwork

TIMEOUT = float(os.environ.get("ANONIMISEREN_SERVICE_OFFICE_TIMEOUT", "120"))
# What a zipped document may hold unpacked; a small file can unpack to gigabytes.
MAX_UNPACKED = 400 * 1024 * 1024
MAX_ENTRIES = 5000

LOG = logging.getLogger("anonimiseren.office")

_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
# type -> (the LibreOffice import filter, file extension)
TYPES = {
    "docx": ("MS Word 2007 XML", "docx"),
    "doc": ("MS Word 97", "doc"),
    "odt": ("writer8", "odt"),
    "rtf": ("Rich Text Format", "rtf"),
}
_EXPORT = 'pdf:writer_pdf_Export:{"ExportNotesInMargin":{"type":"boolean","value":"true"},"ExportBookmarks":{"type":"boolean","value":"false"}}'

_SETTINGS = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
</oor:items>
"""


def program() -> str | None:
    return shutil.which("soffice") or shutil.which("libreoffice")


def available() -> bool:
    return program() is not None


def _zip_names(data: bytes) -> set[str] | None:
    """The names in a zipped document, or None when it is not a sound zip of a
    reasonable size."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_ENTRIES or sum(entry.file_size for entry in entries) > MAX_UNPACKED:
                return None
            if any(entry.flag_bits & 0x1 for entry in entries):
                return None
            return {entry.filename for entry in entries}
    except (zipfile.BadZipFile, OSError, ValueError):
        return None


def recognise(data: bytes) -> str | None:
    """The type of Word document, judged on the content."""
    if data.startswith(b"PK\x03\x04"):
        names = _zip_names(data)
        if names is None:
            return None
        if "word/document.xml" in names:
            return "docx"
        if "mimetype" in names and "content.xml" in names:
            try:
                with zipfile.ZipFile(io.BytesIO(data)) as archive:
                    if archive.read("mimetype").strip() == b"application/vnd.oasis.opendocument.text":
                        return "odt"
            except (zipfile.BadZipFile, OSError, ValueError, RuntimeError):
                return None
        return None
    # An Outlook message and an Excel sheet start the same way; only a Word
    # document has this stream.
    if data.startswith(_OLE) and "WordDocument".encode("utf-16-le") in data:
        return "doc"
    if data[:6].lower().startswith(b"{\\rtf"):
        return "rtf"
    return None


def protected(data: bytes) -> bool:
    """A document with a password: an encrypted docx is not a zip but a
    container with this stream."""
    return data.startswith(_OLE) and "EncryptedPackage".encode("utf-16-le") in data


def to_pdf(data: bytes, max_pages: int) -> bytes:
    kind = recognise(data)
    if kind is None:
        raise pdfwork.PdfError("ENCRYPTED_DOCUMENT" if protected(data) else "UNSUPPORTED_FORMAT")
    soffice = program()
    if soffice is None:
        raise pdfwork.PdfError("CONVERTER_MISSING")
    filter_name, extension = TYPES[kind]
    with tempfile.TemporaryDirectory(prefix="office-") as folder:
        profile = os.path.join(folder, "profile")
        os.makedirs(os.path.join(profile, "user"), mode=0o700)
        with open(os.path.join(profile, "user", "registrymodifications.xcu"), "w", encoding="utf-8") as settings:
            settings.write(_SETTINGS)
        source = os.path.join(folder, f"document.{extension}")
        with open(source, "wb") as handle:
            handle.write(data)
        output = os.path.join(folder, "out")
        os.mkdir(output, mode=0o700)
        command = [
            soffice, f"-env:UserInstallation=file://{profile}", "--headless", "--invisible", "--norestore", "--nolockcheck", "--nodefault", "--nologo",
            f"--infilter={filter_name}", "--convert-to", _EXPORT, "--outdir", output, source,
        ]
        environment = {"HOME": folder, "TMPDIR": folder, "PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C.UTF-8"}
        try:
            errors = open(os.path.join(folder, "errors.txt"), "wb")
            process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=errors, stdin=subprocess.DEVNULL, env=environment, cwd=folder, start_new_session=True)
        except OSError:
            raise pdfwork.PdfError("CONVERTER_MISSING") from None
        try:
            process.wait(timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            LOG.warning("LibreOffice was stopped after %s seconds", TIMEOUT)
            raise pdfwork.PdfError("CONVERSION_FAILED") from None
        finally:
            # LibreOffice starts helper processes; none may outlive the request.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            process.wait()
            errors.close()
        try:
            with open(os.path.join(output, "document.pdf"), "rb") as handle:
                pdf = handle.read()
        except OSError:
            # What LibreOffice itself reported; it does not print document text.
            with open(os.path.join(folder, "errors.txt"), "rb") as handle:
                LOG.warning("LibreOffice made no PDF (exit code %s, type %s): %s", process.returncode, kind, handle.read()[-400:].decode("utf-8", "replace").strip())
            raise pdfwork.PdfError("CONVERSION_FAILED") from None
    if not pdf.startswith(b"%PDF-"):
        raise pdfwork.PdfError("CONVERSION_FAILED")
    with pdfwork.LOCK:
        pdfwork.open_document(pdf, max_pages).close()
    return pdf

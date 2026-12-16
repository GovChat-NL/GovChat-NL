"""Turns an uploaded picture into a PDF, one page per picture, so that the
rest of the app only ever handles PDFs.

Every picture is decoded and saved again. What the file carried besides the
picture itself (camera, location, author, a thumbnail of the uncropped photo)
is therefore not in the PDF."""
from __future__ import annotations

import io
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

import pdfwork

FORMATS = ("PNG", "JPEG", "TIFF", "BMP", "WEBP")
# Larger pictures are refused before they are decoded.
MAX_PIXELS = 250_000_000
# A picture is stored at most this large; a page is never rendered sharper.
KEEP_PIXELS = pdfwork.MAX_RENDER_PIXELS
A4_LONG = 841.89
QUALITY = 90


def is_image(data: bytes) -> bool:
    head = data[:16]
    return (
        head.startswith(b"\x89PNG\r\n\x1a\n") or head.startswith(b"\xff\xd8\xff") or head[:4] in (b"II*\x00", b"MM\x00*")
        or head.startswith(b"BM") or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")
    )


def _page_size(image: Image.Image) -> tuple[float, float]:
    """The size a scanner recorded when that gives an ordinary sheet;
    otherwise the picture is fitted on A4. A photo or screenshot often says
    72 dpi, which would make a page of metres wide."""
    width, height = image.size
    try:
        dpi_x, dpi_y = (float(value) for value in image.info.get("dpi", (0, 0)))
    except (TypeError, ValueError):
        dpi_x = dpi_y = 0.0
    if dpi_x >= 100 and dpi_y >= 100:
        page = (width * 72 / dpi_x, height * 72 / dpi_y)
        if min(page) >= 200 and max(page) <= 1300:
            return page
    scale = A4_LONG / max(width, height)
    return max(1.0, width * scale), max(1.0, height * scale)


def _prepared(image: Image.Image) -> Image.Image:
    image = ImageOps.exif_transpose(image)
    size = _page_size(image)
    if image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info):
        image = image.convert("RGBA")
        white = Image.new("RGB", image.size, "white")
        white.paste(image, mask=image.getchannel("A"))
        image = white
    elif image.mode not in ("RGB", "L"):
        image = image.convert("L" if image.mode in ("1", "I", "I;16", "F") else "RGB")
    if image.size[0] * image.size[1] > KEEP_PIXELS:
        factor = (KEEP_PIXELS / (image.size[0] * image.size[1])) ** 0.5
        image = image.resize((max(1, int(image.size[0] * factor)), max(1, int(image.size[1] * factor))), Image.LANCZOS)
    image.info["page"] = size
    return image


def to_pdf(data: bytes, max_pages: int) -> bytes:
    """A PDF with one page per picture in the file (a TIFF can hold several)."""
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            source = Image.open(io.BytesIO(data), formats=FORMATS)
            frames = getattr(source, "n_frames", 1) if source.format == "TIFF" else 1
            if frames > max_pages:
                raise pdfwork.PdfError("TOO_MANY_PAGES")
            output = io.BytesIO()
            pdf = canvas.Canvas(output, pageCompression=1)
            for index in range(frames):
                source.seek(index)
                if source.size[0] * source.size[1] > MAX_PIXELS:
                    raise pdfwork.PdfError("PAGE_TOO_LARGE")
                if source.format == "JPEG":
                    # Decodes a very large photo directly at a smaller size.
                    limit = int(KEEP_PIXELS ** 0.5 * 2)
                    source.draft(None, (limit, limit))
                image = _prepared(source.copy())
                width, height = image.info["page"]
                encoded = io.BytesIO()
                image.save(encoded, format="JPEG", quality=QUALITY)
                encoded.seek(0)
                pdf.setPageSize((width, height))
                pdf.drawImage(ImageReader(encoded), 0, 0, width=width, height=height)
                pdf.showPage()
            pdf.save()
            return output.getvalue()
    except pdfwork.PdfError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise pdfwork.PdfError("PAGE_TOO_LARGE") from None
    except UnidentifiedImageError:
        raise pdfwork.PdfError("UNSUPPORTED_FORMAT") from None
    except Exception:
        raise pdfwork.PdfError("UNREADABLE_DOCUMENT") from None

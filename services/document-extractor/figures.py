"""Bounded subprocess: find PDF pages with large pictures and render them as PNG.

Used for describing figures (charts, diagrams, photos) with a vision model.
Only page numbers and file names leave this worker; never text, filenames of
the upload or parser errors. PDFium runs here, not in the service process,
with CPU and memory limits, so a hostile PDF can only stop this worker.

Usage: figures.py PDF OUTDIR MAX_PAGES
"""
import json
import pathlib
import resource
import struct
import sys
import zlib

import pypdfium2 as pdfium
import pypdfium2.raw as raw

MIN_FRACTION = 0.10   # pictures must cover at least 10% of the page together
MIN_SIDE_PT = 72      # ignore logos and icons smaller than one inch
MAX_SIDE_PX = 1568    # long side of the rendered page, as for chat images
MIN_TEXT_CHARS = 16   # fewer characters: a scan, which OCR already reads


def picture_fraction(page):
    width, height = page.get_size()
    if width <= 0 or height <= 0:
        return 0.0
    area = 0.0
    for obj in page.get_objects(filter=(raw.FPDF_PAGEOBJ_IMAGE,), max_depth=2):
        left, bottom, right, top = obj.get_bounds()
        w, h = max(0.0, min(right, width) - max(left, 0)), max(0.0, min(top, height) - max(bottom, 0))
        if w >= MIN_SIDE_PT and h >= MIN_SIDE_PT:
            area += w * h
    return min(1.0, area / (width * height))


def png(width, height, rows):
    """Minimal PNG encoder for 8-bit RGB rows; no image library needed."""
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    body = b''.join(b'\x00' + row for row in rows)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(body, 6)) + chunk(b'IEND', b''))


def render(page, target):
    width, height = page.get_size()
    scale = MAX_SIDE_PX / max(width, height)
    bitmap = page.render(scale=scale, rev_byteorder=True, force_bitmap_format=raw.FPDFBitmap_BGR,
                         draw_annots=False, may_draw_forms=False)
    try:
        w, h, stride = bitmap.width, bitmap.height, bitmap.stride
        buffer = bytes(bitmap.buffer)
        rows = [buffer[y * stride: y * stride + w * 3] for y in range(h)]
        target.write_bytes(png(w, h, rows))
    finally:
        bitmap.close()


def figure_pages(path, outdir, max_pages):
    pdf = pdfium.PdfDocument(str(path))
    try:
        candidates = []
        for index in range(len(pdf)):
            page = pdf[index]
            try:
                # A page without a text layer is a scan: OCR reads it, so it is skipped here.
                textpage = page.get_textpage()
                try:
                    has_text = textpage.count_chars() >= MIN_TEXT_CHARS
                finally:
                    textpage.close()
                if has_text and picture_fraction(page) >= MIN_FRACTION:
                    candidates.append(index)
            finally:
                page.close()
        chosen = candidates[:max_pages]
        result = []
        for index in chosen:
            page = pdf[index]
            try:
                target = pathlib.Path(outdir) / f'page-{index + 1}.png'
                render(page, target)
                result.append({'page': index + 1, 'file': target.name})
            finally:
                page.close()
        return {'pages': result, 'candidates': len(candidates)}
    finally:
        pdf.close()


if __name__ == '__main__':
    resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
    try:
        print(json.dumps(figure_pages(sys.argv[1], sys.argv[2], int(sys.argv[3]))))
    except Exception:
        print(json.dumps({'error': 'invalid_or_unsupported_document'}))
        sys.exit(1)

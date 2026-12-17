"""Bounded subprocess: count PDF pages without a usable text layer.

Only a count leaves this worker; never page text, filenames or parser errors.
A page counts as text-less when its text layer holds fewer than MIN_CHARS
letters or digits, as on a scan or a photographed page.
"""
import io
import json
import pathlib
import resource
import sys

from pypdf import PdfReader

MIN_CHARS = 16


def textless_pages(path):
    pdf = PdfReader(io.BytesIO(pathlib.Path(path).read_bytes()), strict=False)
    count = 0
    for page in pdf.pages:
        text = page.extract_text() or ''
        if sum(c.isalnum() for c in text) < MIN_CHARS:
            count += 1
    return {'pages': len(pdf.pages), 'textless': count}


if __name__ == '__main__':
    resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))
    try:
        print(json.dumps(textless_pages(sys.argv[1])))
    except Exception:
        print(json.dumps({'error': 'invalid_or_unsupported_document'}))
        sys.exit(1)

"""Opt-in PDF admission, isolated splitting/extraction and durable page evidence.

Only the extraction child contacts the configured Tika service. The splitter
never interprets actions, opens URLs, or extracts embedded files.
"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

VERSION = 'pypdf-7.2.0/pagewise-v1'
PROGRESS = {'pdf_pages_total', 'pdf_pages_completed', 'pdf_pages_reused',
            'pdf_page_attempts', 'pdf_page_failures', 'pdf_incomplete'}


class PdfError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


class Incomplete(PdfError):
    pass


def digest(value):
    return hashlib.sha256(value).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'))


def policy_from_env():
    if os.getenv('OBV_PDF_PAGEWISE', '0') == '0':
        return None
    if os.getenv('OBV_PDF_PAGEWISE') != '1':
        raise PdfError('pdf_invalid_policy')
    identities = [os.getenv(k, '') for k in ('OBV_PDF_POLICY_ID', 'OBV_PDF_DECODER_READY_POLICY')]
    if any(not re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}', v) for v in identities):
        raise PdfError('pdf_explicit_decoder_ready_policy_required')
    values = {'identity': identities[0], 'decoder_ready': identities[1], 'version': VERSION}
    for key, default, low, high in (
        ('max_bytes', 67108864, 1024, 268435456), ('max_pages', 500, 1, 2000),
        ('max_page_bytes', 16777216, 1024, 67108864),
        ('max_split_bytes', 268435456, 1024, 536870912),
        ('address_space', 536870912, 134217728, 2147483648),
        ('cpu_seconds', 30, 1, 120), ('split_seconds', 60, 1, 120),
        ('page_seconds', 120, 1, 120), ('pages_per_delivery', 10, 1, 2000),
        ('page_attempts', 3, 1, 10), ('max_attachments', 20, 1, 100),
        ('max_document_bytes', 268435456, 1024, 536870912),
        ('max_document_pages', 1000, 1, 4000)):
        try:
            value = int(os.getenv('OBV_PDF_' + key.upper(), str(default)))
        except ValueError:
            raise PdfError('pdf_invalid_policy') from None
        if not low <= value <= high:
            raise PdfError('pdf_invalid_policy')
        values[key] = value
    return values


def checkpoint(state):
    """Separate thread-owned connections; content is never an observer payload."""
    directory = Path(state) / 'pdf-checkpoints'
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(directory, 0o700)
    path = directory / 'pages.sqlite'
    # Precreate with protected permissions before SQLite can create a WAL.
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    os.chmod(path, 0o600)
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    db.executescript('''PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS attachments (
          run TEXT, entity TEXT, attachment TEXT, fingerprint TEXT NOT NULL,
          original_hash TEXT NOT NULL, policy TEXT NOT NULL, page_count INTEGER NOT NULL,
          PRIMARY KEY(run,entity,attachment));
        CREATE TABLE IF NOT EXISTS page_text (
          run TEXT, entity TEXT, attachment TEXT, page INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
          text TEXT, text_hash TEXT, page_hash TEXT NOT NULL, provenance TEXT,
          PRIMARY KEY(run,entity,attachment,page));''')
    return db


def child_run(mode, directory, policy, timeout):
    """Parent wall deadline is independent of parser/HTTP/socket cooperation."""
    if timeout <= 0:
        raise Incomplete('pdf_resume_time_budget')
    with subprocess.Popen([sys.executable, str(Path(__file__).resolve()), mode,
                           str(directory), canonical(policy)],
                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL, start_new_session=True) as process:
        try:
            code = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            raise PdfError('pdf_' + mode + '_deadline') from None
    if code:
        raise PdfError('pdf_' + mode + '_rejected')


def split_original(data, directory, policy, deadline=None):
    if not data or len(data) > policy['max_bytes']:
        raise PdfError('pdf_byte_limit')
    (directory / 'original.pdf').write_bytes(data)
    remaining = deadline - time.monotonic() if deadline else policy['split_seconds']
    try:
        child_run('split', directory, policy, min(policy['split_seconds'], remaining))
    except PdfError:
        if deadline and time.monotonic() >= deadline:
            raise Incomplete('pdf_resume_time_budget') from None
        raise
    try:
        manifest = json.loads((directory / 'manifest.json').read_bytes())
        count = manifest['page_count']
        if type(count) is not int or not 1 <= count <= policy['max_pages']:
            raise ValueError()
        pages = sorted(directory.glob('page-*.pdf'))
        if len(pages) != count or manifest['original_hash'] != digest(data):
            raise ValueError()
        total = 0
        for number in range(count):
            page = directory / f'page-{number:06}.pdf'
            size = page.stat().st_size
            total += size
            if not 0 < size <= policy['max_page_bytes'] or total > policy['max_split_bytes']:
                raise ValueError()
        return count
    except (ValueError, KeyError, OSError, TypeError):
        raise PdfError('pdf_invalid_split_manifest') from None


def extract_page(data, policy, tika, max_chars, deadline=None):
    with tempfile.TemporaryDirectory(prefix='pdf-page-') as temporary:
        directory = Path(temporary)
        (directory / 'input.pdf').write_bytes(data)
        settings = {**policy, 'tika': tika, 'max_chars': max_chars}
        remaining = deadline - time.monotonic() if deadline else policy['page_seconds']
        try:
            child_run('extract', directory, settings, min(policy['page_seconds'], remaining))
        except PdfError:
            if deadline and time.monotonic() >= deadline:
                raise Incomplete('pdf_resume_time_budget') from None
            raise
        raw = (directory / 'text.txt').read_bytes()
        if len(raw) > max_chars * 4:
            raise PdfError('pdf_response_size_limit')
        try:
            text = raw.decode('utf-8', errors='strict').strip()
        except UnicodeError:
            raise PdfError('pdf_invalid_utf8_response') from None
        if not text or len(text) > max_chars:
            raise PdfError('pdf_empty_or_oversize_page_text')
        return text


class Pipeline:
    def __init__(self, state, policy, tika, max_chars, extractor=extract_page):
        self.state, self.tika, self.max_chars = state, tika, max_chars
        self.policy = {**policy, 'max_chars': max_chars, 'tika_endpoint_hash': digest(tika.encode()),
                       'http_attempts': int(os.getenv('OBV_HTTP_ATTEMPTS', '4')),
                       'http_timeout': int(os.getenv('OBV_HTTP_TIMEOUT_SECONDS', '120'))}
        self.extractor = extractor
        # One PDF at a time per worker, no waiting queue beyond document workers.
        self.slot = threading.BoundedSemaphore(1)

    def extract(self, data, run, entity, attachment, delivery, deadline, progress):
        admission_deadline = deadline or time.monotonic() + self.policy['split_seconds']
        remaining = admission_deadline - time.monotonic()
        if remaining <= 0 or not self.slot.acquire(timeout=max(0, remaining)):
            raise Incomplete('pdf_resume_admission_budget')
        try:
            # Also serialize independent Pipeline instances/processes sharing
            # the protected state, without holding a SQLite transaction over HTTP.
            import fcntl
            with contextlib.closing(checkpoint(self.state)):
                pass
            with open(Path(self.state) / 'pdf-checkpoints' / 'admission.lock', 'a+b') as handle:
                os.chmod(handle.name, 0o600)
                while True:
                    try:
                        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        if time.monotonic() >= admission_deadline:
                            raise Incomplete('pdf_resume_admission_budget')
                        time.sleep(0.05)
                return self._extract(data, run, entity, attachment, delivery, deadline, progress)
        finally:
            self.slot.release()

    def _extract(self, data, run, entity, attachment, delivery, deadline, progress):
        p = self.policy
        original_hash = digest(data)
        fingerprint = digest(canonical({'original': original_hash, 'policy': p}).encode())
        key = (run, entity, attachment)
        with tempfile.TemporaryDirectory(prefix='pdf-split-') as temporary, contextlib.closing(checkpoint(self.state)) as db:
            directory = Path(temporary)
            count = split_original(data, directory, p, deadline)
            manifest = json.loads((directory / 'manifest.json').read_bytes())
            blank_pages = manifest.get('blank_pages', [])
            if (not isinstance(blank_pages, list) or len(set(blank_pages)) != len(blank_pages)
                    or any(type(i) is not int or i < 0 or i >= count for i in blank_pages)):
                raise PdfError('pdf_invalid_split_manifest')
            blank_pages = set(blank_pages)
            delivery['pages'] += count
            if delivery['bytes'] > p['max_document_bytes'] or delivery['pages'] > p['max_document_pages']:
                raise PdfError('pdf_document_aggregate_limit')
            progress['pdf_pages_total'] = progress.get('pdf_pages_total', 0) + count
            old = db.execute('SELECT * FROM attachments WHERE run=? AND entity=? AND attachment=?', key).fetchone()
            with db:
                if old and old['fingerprint'] != fingerprint:
                    db.execute('DELETE FROM page_text WHERE run=? AND entity=? AND attachment=?', key)
                    db.execute('DELETE FROM attachments WHERE run=? AND entity=? AND attachment=?', key)
                    old = None
                if old and (old['page_count'] != count or old['original_hash'] != original_hash or old['policy'] != canonical(p)):
                    raise PdfError('pdf_checkpoint_manifest_mismatch')
                db.execute('INSERT OR IGNORE INTO attachments VALUES(?,?,?,?,?,?,?)',
                           (*key, fingerprint, original_hash, canonical(p), count))
            parts, provenance = [], []
            for page in range(count):
                page_data = (directory / f'page-{page:06}.pdf').read_bytes()
                page_hash = digest(page_data)
                row = db.execute('SELECT * FROM page_text WHERE run=? AND entity=? AND attachment=? AND page=?', (*key, page)).fetchone()
                if row and row['page_hash'] != page_hash:
                    raise PdfError('pdf_checkpoint_page_mismatch')
                if row and row['status'] == 'complete':
                    text = row['text']
                    proof = {'page': page, 'page_hash': page_hash, 'original_hash': original_hash,
                             'fingerprint': fingerprint, 'method': 'tika_pagewise', 'structurally_blank': page in blank_pages}
                    if (not isinstance(text, str) or (not text.strip() and page not in blank_pages) or len(text) > self.max_chars
                            or row['text_hash'] != digest(text.encode()) or row['provenance'] != canonical(proof)):
                        raise PdfError('pdf_checkpoint_text_mismatch')
                    progress['pdf_pages_reused'] = progress.get('pdf_pages_reused', 0) + 1
                else:
                    if delivery['calls'] >= p['pages_per_delivery'] or (deadline and time.monotonic() >= deadline):
                        progress['pdf_incomplete'] = 1
                        raise Incomplete('pdf_resume_page_budget')
                    attempts = row['attempts'] if row else 0
                    if attempts >= p['page_attempts']:
                        raise PdfError('pdf_page_attempts_exhausted')
                    with db:
                        db.execute('''INSERT INTO page_text(run,entity,attachment,page,attempts,status,page_hash)
                          VALUES(?,?,?,?,?,'running',?) ON CONFLICT(run,entity,attachment,page)
                          DO UPDATE SET attempts=excluded.attempts,status='running' ''', (*key, page, attempts + 1, page_hash))
                    delivery['calls'] += 1
                    progress['pdf_page_attempts'] = progress.get('pdf_page_attempts', 0) + 1
                    try:
                        # An empty page is accepted only when the isolated parser
                        # proved it has no drawing/content stream. Empty OCR is
                        # never silently converted to a blank page.
                        text = '' if page in blank_pages else self.extractor(page_data, p, self.tika, self.max_chars, deadline)
                        if not isinstance(text, str) or (not text.strip() and page not in blank_pages) or len(text) > self.max_chars:
                            raise PdfError('pdf_empty_or_oversize_page_text')
                    except Incomplete:
                        with db:
                            db.execute("UPDATE page_text SET status='incomplete' WHERE run=? AND entity=? AND attachment=? AND page=?", (*key, page))
                        progress['pdf_incomplete'] = 1
                        raise
                    except Exception:
                        with db:
                            db.execute("UPDATE page_text SET status='failed' WHERE run=? AND entity=? AND attachment=? AND page=?", (*key, page))
                        progress['pdf_page_failures'] = progress.get('pdf_page_failures', 0) + 1
                        raise
                    proof = {'page': page, 'page_hash': page_hash, 'original_hash': original_hash,
                             'fingerprint': fingerprint, 'method': 'tika_pagewise', 'structurally_blank': page in blank_pages}
                    with db:
                        db.execute("UPDATE page_text SET status='complete',text=?,text_hash=?,provenance=? WHERE run=? AND entity=? AND attachment=? AND page=?",
                                   (text, digest(text.encode()), canonical(proof), *key, page))
                    progress['pdf_pages_completed'] = progress.get('pdf_pages_completed', 0) + 1
                parts.append(text)
                provenance.append(proof)
                if sum(map(len, parts)) + 2 * (len(parts) - 1) > self.max_chars:
                    raise PdfError('pdf_document_character_limit')
            # Exact cardinality and ordering; stale/out-of-range rows fail closed.
            rows = db.execute('SELECT page,status FROM page_text WHERE run=? AND entity=? AND attachment=? ORDER BY page', key).fetchall()
            if [(r['page'], r['status']) for r in rows] != [(i, 'complete') for i in range(count)]:
                raise PdfError('pdf_checkpoint_page_set_mismatch')
            assembled = '\n\n'.join(parts)
            if not assembled.strip():
                raise PdfError('pdf_document_empty_text')
            return assembled, {'method': 'tika_pagewise', 'sha256': original_hash,
                'fingerprint': fingerprint, 'policy': p, 'page_count': count,
                'pages': provenance, 'bytes': len(data), 'characters': sum(map(len, parts)) + 2 * (count - 1)}


def limits(policy):
    import resource
    resource.setrlimit(resource.RLIMIT_AS, (policy['address_space'], policy['address_space']))
    resource.setrlimit(resource.RLIMIT_CPU, (policy['cpu_seconds'], policy['cpu_seconds']))
    resource.setrlimit(resource.RLIMIT_FSIZE, (policy['max_split_bytes'], policy['max_split_bytes']))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))


def split_child(directory, policy):
    import io
    import logging
    import socket
    import warnings
    import pypdf
    from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject, StreamObject
    if pypdf.__version__ != '7.2.0':
        raise PdfError('pdf_dependency_version_mismatch')
    def denied(*args, **kwargs):
        raise PdfError('pdf_network_forbidden')
    socket.socket = denied
    socket.create_connection = denied
    class RejectWarning(logging.Handler):
        def emit(self, record):
            if record.levelno >= logging.WARNING:
                raise PdfError('pdf_malformed')
    logging.getLogger('pypdf').addHandler(RejectWarning())
    warnings.simplefilter('error')
    data = (directory / 'original.pdf').read_bytes()
    if (len(data) > policy['max_bytes'] or not data.startswith(b'%PDF-')
            or not data.rstrip().endswith(b'%%EOF')):
        raise PdfError('pdf_malformed')
    reader = pypdf.PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise PdfError('pdf_encrypted')
    # Walk the complete reachable graph AND xref objects, not just page roots.
    forbidden = {'/AcroForm', '/JS',
                 '/JavaScript', '/Launch', '/EmbeddedFiles', '/EF', '/AF',
                 '/XFA', '/RichMedia', '/Collection', '/SubmitForm',
                 '/ImportData', '/GoToR', '/GoToE', '/Sound', '/Movie'}
    seen = set()
    def inspect(obj, depth=0):
        if depth > 100 or len(seen) > 100000:
            raise PdfError('pdf_object_limit')
        if isinstance(obj, IndirectObject):
            identity = ('ref', obj.idnum, obj.generation)
            if identity in seen:
                return
            seen.add(identity)
            inspect(obj.get_object(), depth + 1)
        elif isinstance(obj, (DictionaryObject, ArrayObject)):
            identity = ('direct', id(obj))
            if identity in seen:
                return
            seen.add(identity)
            if isinstance(obj, DictionaryObject):
                if forbidden.intersection(obj.keys()) or str(obj.get('/Type')) in ('/Filespec', '/EmbeddedFile'):
                    raise PdfError('pdf_unsupported_active_content')
                if (isinstance(obj, StreamObject) and '/F' in obj) or str(obj.get('/S')) in (
                        '/JavaScript', '/Launch', '/SubmitForm', '/ImportData', '/GoToR', '/GoToE'):
                    raise PdfError('pdf_unsupported_active_content')
                for value in obj.values():
                    inspect(value, depth + 1)
            else:
                for value in obj:
                    inspect(value, depth + 1)
    inspect(reader.trailer)
    for generation, objects in reader.xref.items():
        if generation != 65535:
            for number in objects:
                if number:
                    inspect(IndirectObject(number, generation, reader))
    for number in reader.xref_objStm:
        inspect(IndirectObject(number, 0, reader))
    count = len(reader.pages)
    if not 1 <= count <= policy['max_pages']:
        raise PdfError('pdf_page_limit')
    total, blank_pages = 0, []
    for number, page in enumerate(reader.pages):
        writer = pypdf.PdfWriter()
        # Do not propagate annotations, page actions or document-level actions
        # into the independent extraction PDF. Passive links are not executed.
        writer.add_page(page, excluded_keys=['/Annots', '/AA'])
        content = page.get_contents()
        if content is None or not content.get_data().strip():
            blank_pages.append(number)
        output = io.BytesIO()
        writer.write(output)
        raw = output.getvalue()
        total += len(raw)
        if len(raw) > policy['max_page_bytes'] or total > policy['max_split_bytes']:
            raise PdfError('pdf_split_byte_limit')
        (directory / f'page-{number:06}.pdf').write_bytes(raw)
    (directory / 'manifest.json').write_text(canonical({'page_count': count, 'original_hash': digest(data),
                                                     'blank_pages': blank_pages}))


def extract_child(directory, policy):
    # Reuse the existing HTTP retry/call/size bounds, but enforce a hard wall
    # deadline by killing this dedicated child from its parent.
    from worker import Http
    http = Http()
    http.deadline = time.monotonic() + policy['page_seconds']
    raw, headers = http.request(policy['tika'], 'PUT', (directory / 'input.pdf').read_bytes(),
                               {'Accept': 'text/plain', 'Content-Type': 'application/pdf'},
                               max_bytes=policy['max_chars'] * 4)
    mime = next((v for k, v in headers.items() if k.lower() == 'content-type'), '').lower().split(';')[0].strip()
    if mime != 'text/plain' or raw.lstrip().lower().startswith((b'<html', b'<!doctype html')):
        raise PdfError('pdf_invalid_response_type')
    (directory / 'text.txt').write_bytes(raw)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        mode, location, serialized = sys.argv[1:]
        policy = json.loads(serialized)
        limits(policy)
        {'split': split_child, 'extract': extract_child}[mode](Path(location), policy)
    except BaseException:
        sys.exit(1)

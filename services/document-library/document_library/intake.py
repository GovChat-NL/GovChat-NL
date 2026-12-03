import hashlib
import io
import re
import time
import uuid
import zipfile
from pathlib import PurePosixPath

from .config import LibraryError


MIMES = {'.pdf': 'application/pdf', '.txt': 'text/plain',
         '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
         '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         '.odt': 'application/vnd.oasis.opendocument.text'}


def filename(value):
    if (not isinstance(value, str) or not value or len(value) > 200
            or value.strip() != value or value in ('.', '..')
            or any(ord(c) < 32 or ord(c) == 127 for c in value)
            or re.search(r'[/\\:<>"|?*]', value) or value.endswith('.')
            or value.split('.')[0].upper() in {'CON', 'PRN', 'AUX', 'NUL',
                                             *('COM' + str(i) for i in range(10)),
                                             *('LPT' + str(i) for i in range(10))}):
        raise LibraryError('invalid_filename')
    suffix = PurePosixPath(value).suffix.lower()
    if suffix not in MIMES:
        raise LibraryError('unsupported_format', 415)
    return value, suffix


def validate_content(name, data, config):
    _, suffix = filename(name)
    if not data:
        raise LibraryError('empty_document')
    if len(data) > config.max_bytes:
        raise LibraryError('document_too_large', 413)
    if suffix == '.txt':
        try:
            text = data.decode('utf-8-sig')
        except UnicodeError:
            raise LibraryError('invalid_utf8') from None
        if '\x00' in text:
            raise LibraryError('invalid_text')
    elif suffix == '.pdf':
        if not data.startswith(b'%PDF-'):
            raise LibraryError('format_mismatch', 415)
    else:
        expected = {'.docx': 'word/document.xml', '.pptx': 'ppt/presentation.xml',
                    '.xlsx': 'xl/workbook.xml', '.odt': 'content.xml'}[suffix]
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                members = archive.infolist()
                if (len(members) > 2000 or sum(m.file_size for m in members) > 100 * 1024 * 1024
                        or any(m.file_size > 20 * 1024 * 1024 or m.flag_bits & 1
                               or m.file_size > max(1, m.compress_size) * 200
                               or m.filename.startswith(('/', '\\')) or '\\' in m.filename
                               or ':' in m.filename or '..' in PurePosixPath(m.filename).parts
                               or (m.external_attr >> 16) & 0o170000 == 0o120000
                               or 'vbaproject' in m.filename.lower() for m in members)):
                    raise LibraryError('unsafe_archive', 415)
                if expected not in archive.namelist():
                    raise LibraryError('format_mismatch', 415)
                if suffix == '.odt' and archive.read('mimetype') != MIMES[suffix].encode():
                    raise LibraryError('format_mismatch', 415)
        except (zipfile.BadZipFile, KeyError, RuntimeError, NotImplementedError):
            raise LibraryError('invalid_archive', 415) from None
    return MIMES[suffix]


class Intake:
    def __init__(self, storage):
        self.storage, self.config = storage, storage.config

    def submit(self, name, data, source=None, document_id=None):
        mime = validate_content(name, data, self.config)
        digest = hashlib.sha256(data).hexdigest()
        now, version = time.time(), str(uuid.uuid4())
        blob_written = False
        try:
            with self.storage.transaction() as db:
                if document_id:
                    if source:
                        raise LibraryError('invalid_source')
                    doc = db.execute('SELECT * FROM documents WHERE id=? AND deleted=0', (document_id,)).fetchone()
                    if not doc:
                        raise LibraryError('document_not_found', 404)
                    if not doc['source'].startswith('upload:'):
                        raise LibraryError('watched_document_replacement_forbidden', 409)
                    source = doc['source']
                else:
                    source = source or 'upload:' + str(uuid.uuid4())
                    doc = db.execute('SELECT * FROM documents WHERE source=?', (source,)).fetchone()
                if db.execute('SELECT 1 FROM tombstones WHERE source=? AND hash=?', (source, digest)).fetchone():
                    raise LibraryError('tombstoned_source_version', 409)
                if doc and doc['desired']:
                    prior = db.execute('SELECT * FROM versions WHERE id=?', (doc['desired'],)).fetchone()
                    if prior['hash'] == digest:
                        return {'id': doc['id'], 'version_id': prior['id'], 'status': prior['state'], 'duplicate': True}
                count = db.execute('SELECT COUNT(*) FROM versions').fetchone()[0]
                total = db.execute("SELECT COALESCE(SUM(size),0) FROM versions WHERE state!='cleaned'").fetchone()[0]
                if count >= self.config.max_versions or total + len(data) > self.config.max_storage_bytes:
                    raise LibraryError('storage_capacity_exceeded', 507)
                if not doc:
                    if db.execute('SELECT COUNT(*) FROM documents').fetchone()[0] >= self.config.max_documents:
                        raise LibraryError('document_capacity_exceeded', 507)
                    doc_id = str(uuid.uuid4())
                    db.execute('INSERT INTO documents (id,source,filename,title,created,updated) VALUES (?,?,?,?,?,?)',
                               (doc_id, source, name, name, now, now))
                else:
                    doc_id = doc['id']
                    if doc['desired'] and doc['desired'] != doc['active']:
                        db.execute("UPDATE versions SET state='obsolete',cleanup_due=0 WHERE id=?", (doc['desired'],))
                self.storage.write_blob(version, data)
                blob_written = True
                db.execute('INSERT INTO versions (id,document_id,hash,size,mime,filename,state,created) VALUES (?,?,?,?,?,?,?,?)',
                           (version, doc_id, digest, len(data), mime, name, 'queued', now))
                db.execute('UPDATE documents SET desired=?,filename=?,deleted=0,updated=? WHERE id=?',
                           (version, name, now, doc_id))
            return {'id': doc_id, 'version_id': version, 'status': 'queued', 'duplicate': False}
        except BaseException:
            if blob_written:
                self.storage.blob(version).unlink(missing_ok=True)
            raise

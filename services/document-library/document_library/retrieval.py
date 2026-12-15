import hashlib
import json
import math
import re
import uuid

from .config import LibraryError


def identifier(value):
    try:
        if str(uuid.UUID(value)) != value:
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise LibraryError('invalid_identifier') from None
    return value


def integer(value, default, minimum, maximum):
    if value is None:
        return default
    if isinstance(value, bool) or not re.fullmatch(r'[0-9]{1,9}', str(value)):
        raise LibraryError('invalid_limit_or_offset')
    result = int(value)
    if not minimum <= result <= maximum:
        raise LibraryError('invalid_limit_or_offset')
    return result


def query_text(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 1000 or '\x00' in value:
        raise LibraryError('invalid_query')
    return value.strip()


def passage(version, ordinal, text):
    return {'version_id': version, 'passage_id': f'{version}:{ordinal}', 'ordinal': ordinal, 'text': text}


class Retrieval:
    def __init__(self, storage, index):
        self.storage, self.index = storage, index

    def catalog(self, limit=None, cursor=None, query=None, admin=False):
        limit = integer(limit, 25, 1, 100)
        if cursor:
            identifier(cursor)
        parameters = []
        where = '1=1' if admin else "d.deleted=0 AND v.state='published'"
        if cursor:
            where += ' AND d.id>?'
            parameters.append(cursor)
        if query is not None:
            query = query_text(query)
            where += " AND (d.title LIKE ? ESCAPE '\\' OR d.description LIKE ? ESCAPE '\\')"
            pattern = '%' + query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
            parameters += [pattern, pattern]
        with self.storage.connect() as db:
            rows = db.execute('SELECT d.*,v.size,v.mime,v.hash,v.published_lease,v.summary,v.summary_model,v.summary_truncated,v.filename AS active_filename,'
                              'pending.state AS pending_status,pending.error AS pending_error '
                              'FROM documents d LEFT JOIN versions v ON v.id=d.active '
                              f'LEFT JOIN versions pending ON pending.id=d.desired WHERE {where} '
                              'ORDER BY d.id LIMIT ?', (*parameters, limit + 1)).fetchall()
            results = []
            for row in rows[:limit]:
                entry = {key: row[key] for key in ('id', 'filename', 'title', 'description', 'created', 'updated')}
                entry.update(version_id=row['active'], size=row['size'], mime=row['mime'])
                entry.update(summary=row['summary'], summary_model=row['summary_model'],
                             summary_truncated=None if row['summary_truncated'] is None else bool(row['summary_truncated']))
                entry['filename'] = row['active_filename'] or row['filename']
                if admin:
                    entry.update(deleted=bool(row['deleted']), source=row['source'],
                                 desired_version_id=row['desired'], status=row['pending_status'], error=row['pending_error'])
                results.append(entry)
        return {'documents': results, 'next_cursor': rows[limit - 1]['id'] if len(rows) > limit else None}

    def visible(self, db, document_id, version):
        identifier(document_id)
        identifier(version)
        row = db.execute("SELECT d.*,v.mime,v.size,v.hash,v.filename AS active_filename FROM documents d JOIN versions v ON v.id=d.active "
                         "WHERE d.id=? AND d.deleted=0 AND v.state='published'", (document_id,)).fetchone()
        if not row:
            raise LibraryError('document_not_published', 404)
        if row['active'] != version:
            raise LibraryError('stale_version', 409)
        return row

    def read(self, document_id, version_id, offset=None, limit=None, passage_id=None, describe=False):
        offset = integer(offset, 0, 0, self.storage.config.max_passages)
        limit = integer(limit, 3, 1, 10)
        if passage_id is not None:
            if not isinstance(passage_id, str) or not passage_id.startswith(str(version_id) + ':'):
                raise LibraryError('invalid_passage_identifier')
            offset = integer(passage_id[len(version_id) + 1:], 0, 0, self.storage.config.max_passages)
            limit = 1
        with self.storage.connect() as db:
            self.visible(db, document_id, version_id)
            rows = db.execute('SELECT ordinal,text FROM passages WHERE version_id=? AND ordinal>=? '
                              'ORDER BY ordinal LIMIT ?', (version_id, offset, limit + 1)).fetchall()
            if not rows:
                raise LibraryError('passage_not_found', 404)
            row = self.visible(db, document_id, version_id)
            result = {'id': document_id, 'version_id': version_id,
                      'passages': [passage(version_id, r['ordinal'], r['text']) for r in rows[:limit]],
                      'next_offset': rows[limit]['ordinal'] if len(rows) > limit else None}
            if describe:
                # Reader preview only: lets a viewer show what it opened without a catalog call.
                result.update(title=row['title'], filename=row['active_filename'] or row['filename'], mime=row['mime'])
            return result

    def read_full(self, document_id, version_id):
        # Read only authoritative current published extracted text, never original blobs.
        with self.storage.connect() as db:
            self.visible(db, document_id, version_id)
            size = db.execute('SELECT COUNT(*) AS count,COALESCE(SUM(length(text)),0) AS chars '
                              'FROM passages WHERE version_id=?', (version_id,)).fetchone()
            limit = self.storage.config.full_read_max_chars
            if size['chars'] > limit:
                self.visible(db, document_id, version_id)
                raise LibraryError('FULL_DOCUMENT_TOO_LARGE', 413,
                                   {'total_chars': size['chars'], 'total_passages': size['count'],
                                    'limit_chars': limit})
            rows = db.execute('SELECT ordinal,text FROM passages WHERE version_id=? ORDER BY ordinal',
                              (version_id,)).fetchall()
            if not rows or len(rows) != size['count'] or len(rows) > self.storage.config.max_passages:
                raise LibraryError('invalid_full_document', 503)
            ranges, texts, offset = [], [], 0
            for ordinal, row in enumerate(rows):
                if row['ordinal'] != ordinal or not row['text'] or len(row['text']) > 4000:
                    raise LibraryError('invalid_full_document', 503)
                end = offset + len(row['text'])
                ranges.append({'passage_id': f'{version_id}:{ordinal}', 'ordinal': ordinal,
                               'start_char': offset, 'end_char': end})
                texts.append(row['text'])
                offset = end
            if offset != size['chars'] or offset > limit:
                raise LibraryError('invalid_full_document', 503)
            result = {'id': document_id, 'version_id': version_id, 'completeness': True,
                      'total_chars': offset, 'total_passages': len(rows), 'limit_chars': limit,
                      'text': ''.join(texts), 'passage_ranges': ranges}
            if len(json.dumps(result, ensure_ascii=False).encode('utf-8')) > 4 * 1024 * 1024:
                raise LibraryError('FULL_DOCUMENT_TOO_LARGE', 413,
                                   {'total_chars': offset, 'total_passages': len(rows), 'limit_chars': limit,
                                    'limit_response_bytes': 4 * 1024 * 1024})
            # Fresh visibility query after assembling/serializing, outside a read snapshot.
            self.visible(db, document_id, version_id)
            return result

    def search(self, query, limit=None):
        query, limit = query_text(query), integer(limit, 5, 1, 20)
        matches = self.index.search(query, limit)
        results, seen = [], set()
        # Qdrant is NOT an authority: all identities and passage text come back from SQLite.
        with self.storage.connect() as db:
            for match in matches:
                try:
                    payload, score = match['payload'], match['score']
                    doc_id, version, ordinal = payload['document_id'], payload['version_id'], payload['ordinal']
                    identifier(doc_id)
                    identifier(version)
                    if type(ordinal) is not int or ordinal < 0 or type(score) not in (int, float) or not math.isfinite(score):
                        continue
                    key = (version, ordinal)
                    if key in seen:
                        continue
                    row = db.execute("SELECT d.id,d.title,v.filename,p.text FROM documents d "
                                     "JOIN versions v ON v.id=d.active JOIN passages p ON p.version_id=v.id "
                                     "WHERE d.id=? AND d.deleted=0 AND v.id=? AND v.state='published' "
                                     "AND v.published_lease=? AND p.ordinal=?",
                                     (doc_id, version, payload['publication'], ordinal)).fetchone()
                    if row:
                        seen.add(key)
                        results.append({'id': row['id'], 'title': row['title'], 'filename': row['filename'],
                                        'score': score, **passage(version, ordinal, row['text'])})
                except (KeyError, TypeError, LibraryError):
                    continue
                if len(results) == limit:
                    break
        return {'matches': results, 'candidate_limit': min(200, limit * 10),
                'note': 'Only current published versions are returned; stale candidates may reduce result count.'}

    def content(self, document_id, version_id):
        with self.storage.connect() as db:
            doc = self.visible(db, document_id, version_id)
            path = self.storage.blob(version_id)
            if path.is_symlink():
                raise LibraryError('unsafe_blob', 503)
            try:
                with open(path, 'rb') as source:
                    data = source.read(self.storage.config.max_bytes + 1)
            except OSError:
                raise LibraryError('blob_unavailable', 503) from None
            if (len(data) != doc['size'] or len(data) > self.storage.config.max_bytes
                    or hashlib.sha256(data).hexdigest() != doc['hash']):
                raise LibraryError('invalid_blob', 503)
            # Revalidate after disk I/O, before handing bytes to the caller.
            self.visible(db, document_id, version_id)
            return data, doc['mime'], doc['active_filename']

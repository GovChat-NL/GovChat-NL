import math
import uuid

from .config import LibraryError


class Index:
    def __init__(self, config, transport):
        self.config, self.transport = config, transport
        self.base = config.qdrant_url.rstrip('/') + '/collections/' + config.collection
        self.headers = {'api-key': config.qdrant_token} if config.qdrant_token else {}

    def ensure(self):
        # Idempotent creation; if it already exists Qdrant returns an error, then validate schema.
        try:
            self.transport.json(self.base, 'PUT', {'vectors': {'size': self.config.dimensions, 'distance': 'Cosine'}},
                                self.headers)
        except LibraryError:
            pass
        result = self.transport.json(self.base, headers=self.headers)
        try:
            vectors = result['result']['config']['params']['vectors']
            if vectors['size'] != self.config.dimensions or vectors['distance'] != 'Cosine':
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            raise LibraryError('incompatible_collection', 503) from None

    def embed(self, texts):
        result = self.transport.json(self.config.litellm_url, 'POST',
                                     {'model': self.config.model, 'input': texts},
                                     {'Authorization': 'Bearer ' + self.config.litellm_token},
                                     limit=4 * 1024 * 1024)
        try:
            rows = sorted(result['data'], key=lambda row: row['index'])
            if [row['index'] for row in rows] != list(range(len(texts))):
                raise ValueError()
            vectors = [row['embedding'] for row in rows]
            if any(not isinstance(v, list) or len(v) != self.config.dimensions
                   or any(type(n) not in (int, float) or not math.isfinite(n) for n in v)
                   or not any(n != 0 for n in v) for v in vectors):
                raise ValueError()
            return vectors
        except (KeyError, TypeError, ValueError):
            raise LibraryError('invalid_embedding_response', 502) from None

    def upsert(self, task, passages, check):
        for offset in range(0, len(passages), 16):
            check()
            texts = passages[offset:offset + 16]
            vectors = self.embed(texts)
            check()
            points = [{'id': str(uuid.uuid5(uuid.NAMESPACE_URL, f"{task['id']}:{task['lease']}:{offset + i}")),
                       'vector': vector, 'payload': {'document_id': task['document_id'],
                       'version_id': task['id'], 'publication': task['lease'], 'ordinal': offset + i}}
                      for i, vector in enumerate(vectors)]
            self.operation('/points?wait=true', 'PUT', {'points': points})
        check()

    def operation(self, path, method, data):
        result = self.transport.json(self.base + path, method, data, self.headers)
        if not isinstance(result.get('result'), dict) or result['result'].get('status') != 'completed':
            raise LibraryError('index_operation_not_completed', 502)

    def delete(self, version, publication=None):
        conditions = [{'key': 'version_id', 'match': {'value': version}}]
        if publication:
            conditions.append({'key': 'publication', 'match': {'value': publication}})
        self.operation('/points/delete?wait=true', 'POST', {'filter': {'must': conditions}})

    def search(self, query, limit):
        vector = self.embed([query])[0]
        result = self.transport.json(self.base + '/points/search', 'POST',
                                     {'vector': vector, 'limit': min(200, limit * 10),
                                      'with_payload': True, 'with_vector': False}, self.headers)
        rows = result.get('result')
        if not isinstance(rows, list) or len(rows) > 200:
            raise LibraryError('invalid_search_response', 502)
        return rows

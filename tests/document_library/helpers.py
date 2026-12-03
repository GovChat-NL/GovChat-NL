import sys
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

SERVICE = Path(__file__).resolve().parents[2] / 'services' / 'document-library'
sys.path.insert(0, str(SERVICE))

from document_library.api import API
from document_library.config import Config, LibraryError
from document_library.intake import Intake
from document_library.retrieval import Retrieval
from document_library.storage import Storage
from document_library.worker import Worker


class Parser:
    error = None
    hook = None
    text = None

    def extract(self, data, mime):
        if self.hook:
            self.hook()
        if self.error:
            raise self.error
        return self.text if self.text is not None else data.decode()


class FakeIndex:
    def ensure(self):
        pass

    def __init__(self):
        self.points = []
        self.error = None
        self.delete_error = False
        self.hook = None
        self.deletes = []

    def upsert(self, task, passages, check):
        check()
        for i, _ in enumerate(passages):
            self.points.append({'score': 0.9, 'payload': {'document_id': task['document_id'],
                                'version_id': task['id'], 'publication': task['lease'],
                                'ordinal': i, 'text': 'DO NOT TRUST VECTOR TEXT'}})
            if self.error:
                raise self.error
        if self.hook:
            self.hook()
        check()

    def search(self, query, limit):
        if self.error:
            raise self.error
        return list(self.points)

    def delete(self, version, publication=None):
        self.deletes.append((version, publication))
        if self.delete_error:
            raise LibraryError('upstream_unavailable', 502)
        self.points = [point for point in self.points
                       if not (point['payload']['version_id'] == version
                               and (publication is None or point['payload']['publication'] == publication))]


class LibraryCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.watch = self.root / 'watch'
        self.watch.mkdir()
        self.config = Config(data_dir=self.root / 'data', watch_dir=self.watch,
                             admin_token='a' * 40, tool_token='t' * 40, litellm_token='embedding-secret',
                             dimensions=3, max_bytes=512, max_text_bytes=1024,
                             passage_chars=16, max_passages=100, stable_seconds=0)
        self.storage = Storage(self.config)
        self.intake = Intake(self.storage)
        self.parser, self.index = Parser(), FakeIndex()
        from unittest.mock import Mock
        self.summary = Mock()
        self.summary.generate.return_value = {'summary': 'Synthetic model summary.', 'summary_model': 'mock-model', 'summary_truncated': False}
        self.worker = Worker(self.storage, self.parser, self.index, self.summary)
        self.retrieval = Retrieval(self.storage, self.index)
        self.api = API(self.config, self.storage, self.intake, self.retrieval)

    def submit(self, text=b'coalition agreement housing', name='policy.txt', **kwargs):
        return self.intake.submit(name, text, **kwargs)

    def publish(self, **kwargs):
        result = self.submit(**kwargs)
        self.drain()
        self.assertEqual(self.state(result['version_id']), 'published')
        return result

    def drain(self):
        for _ in range(100):
            if not self.worker.run_once():
                return
        self.fail('worker failed to become idle')

    def state(self, version):
        with self.storage.connect() as db:
            return db.execute('SELECT state FROM versions WHERE id=?', (version,)).fetchone()[0]

    def version(self, version):
        with self.storage.connect() as db:
            return dict(db.execute('SELECT * FROM versions WHERE id=?', (version,)).fetchone())

    def force_available(self, version):
        with self.storage.transaction() as db:
            db.execute('UPDATE versions SET available=0,lease_until=0 WHERE id=?', (version,))

    def assertCode(self, code, callable_, *args, **kwargs):
        with self.assertRaises(LibraryError) as raised:
            callable_(*args, **kwargs)
        self.assertEqual(raised.exception.code, code)
        return raised.exception

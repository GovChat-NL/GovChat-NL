import math
import os
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit


class LibraryError(Exception):
    """Only fixed, non-sensitive error codes cross the API/log boundary."""

    def __init__(self, code, status=400, details=None):
        super().__init__(code)
        self.code, self.status = code, status
        self.details = details or {}


@dataclass(frozen=True)
class Config:
    data_dir: Path = Path('/data')
    watch_dir: Path | None = None
    admin_token: str = ''
    tool_token: str = ''
    tika_url: str = 'http://tika:9998/tika'
    litellm_url: str = 'http://litellm:4000/v1/embeddings'
    litellm_token: str = ''
    summary_url: str = 'http://litellm:4000/v1/chat/completions'
    summary_model: str = 'govchat-summary'
    summary_input_chars: int = 24000
    qdrant_url: str = 'http://qdrant:6333'
    qdrant_token: str = ''
    collection: str = 'govchat_central_documents_v1'
    model: str = 'govchat-embedding'
    dimensions: int = 3072
    max_bytes: int = 10 * 1024 * 1024
    max_text_bytes: int = 2 * 1024 * 1024
    full_read_max_chars: int = 200000
    max_passages: int = 1000
    passage_chars: int = 2000
    http_timeout: float = 30
    processing_timeout: float = 300
    stable_seconds: float = 10
    scan_seconds: float = 5
    max_attempts: int = 4
    max_documents: int = 10000
    max_versions: int = 50000
    max_storage_bytes: int = 10 * 1024 * 1024 * 1024
    max_watch_entries: int = 20000

    def validate(self):
        if type(self.full_read_max_chars) is not int or not 1 <= self.full_read_max_chars <= 400000:
            raise LibraryError('invalid_full_read_limit', 503)
        if not isinstance(self.data_dir, Path):
            raise LibraryError('invalid_data_directory', 503)
        if self.watch_dir:
            data, watch = self.data_dir.absolute(), self.watch_dir.absolute()
            if data == watch or data in watch.parents or watch in data.parents:
                raise LibraryError('overlapping_data_and_watch_directories', 503)
        if (not re.fullmatch(r'[A-Za-z0-9_-]{32,256}', self.admin_token)
                or not re.fullmatch(r'[A-Za-z0-9_-]{32,256}', self.tool_token)
                or self.admin_token == self.tool_token):
            raise LibraryError('invalid_service_credentials', 503)
        if not self.litellm_token:
            raise LibraryError('missing_embedding_credentials', 503)
        if not re.fullmatch(r'govchat_central_documents_[a-z0-9_]+', self.collection):
            raise LibraryError('invalid_dedicated_collection', 503)
        if not re.fullmatch(r'[A-Za-z0-9_./:-]{1,200}', self.summary_model):
            raise LibraryError('invalid_summary_model', 503)
        if type(self.summary_input_chars) is not int or not 1000 <= self.summary_input_chars <= 64000:
            raise LibraryError('invalid_summary_input_limit', 503)
        for url in (self.tika_url, self.litellm_url, self.qdrant_url, self.summary_url):
            try:
                parsed = urlsplit(url)
                parsed.port
            except ValueError:
                raise LibraryError('invalid_internal_endpoint', 503) from None
            if (parsed.scheme not in ('http', 'https') or not parsed.hostname
                    or parsed.username or parsed.password or parsed.query or parsed.fragment):
                raise LibraryError('invalid_internal_endpoint', 503)
        if any(value <= 0 for value in (self.max_bytes, self.max_text_bytes,
                self.max_passages, self.passage_chars, self.http_timeout,
                self.processing_timeout, self.dimensions, self.scan_seconds,
                self.max_attempts, self.max_documents, self.max_versions,
                self.max_storage_bytes, self.max_watch_entries)) or self.stable_seconds < 0:
            raise LibraryError('invalid_limits', 503)
        if any(not math.isfinite(value) for value in (self.http_timeout, self.processing_timeout,
                                                      self.stable_seconds, self.scan_seconds)):
            raise LibraryError('invalid_limits', 503)
        if (self.max_bytes > 50 * 1024 * 1024 or self.max_text_bytes > 4 * 1024 * 1024
                or self.max_passages > 2000 or self.passage_chars > 4000 or self.dimensions > 8192
                or self.http_timeout > 120 or self.processing_timeout > 1800):
            raise LibraryError('limits_exceed_hard_ceiling', 503)

    @classmethod
    def from_env(cls):
        values = {}
        for name, field in cls.__dataclass_fields__.items():
            raw = os.getenv('DOCUMENT_LIBRARY_' + name.upper())
            if raw is None:
                continue
            if name in ('data_dir', 'watch_dir'):
                values[name] = Path(raw) if raw else None
            elif field.type is int:
                values[name] = int(raw)
            elif field.type is float:
                values[name] = float(raw)
            else:
                values[name] = raw
        result = cls(**values)
        result.validate()
        return result

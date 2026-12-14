from .config import LibraryError


class Extraction:
    def __init__(self, config, transport):
        self.config, self.transport = config, transport

    def extract(self, data, mime):
        raw = self.transport.request(self.config.tika_url, 'PUT', data,
                                     {'Content-Type': mime, 'Accept': 'text/plain',
                                      'X-Tika-Timeout-Millis': str(int(self.config.http_timeout * 1000))},
                                     limit=self.config.max_text_bytes)
        try:
            text = raw.decode('utf-8').replace('\r\n', '\n').strip()
        except UnicodeError:
            raise LibraryError('invalid_extracted_encoding', 502) from None
        if not text or '\x00' in text:
            raise LibraryError('empty_or_invalid_extraction', 422)
        return text


def chunk(text, config):
    if not isinstance(text, str) or len(text.encode('utf-8')) > config.max_text_bytes:
        raise LibraryError('extracted_text_too_large', 422)
    # Fixed non-overlapping character passages: identifiers describe passages, NOT PDF pages.
    passages = [text[i:i + config.passage_chars] for i in range(0, len(text), config.passage_chars)]
    if not passages or not text.strip():
        raise LibraryError('empty_or_invalid_extraction', 422)
    if len(passages) > config.max_passages:
        raise LibraryError('too_many_passages', 422)
    return passages

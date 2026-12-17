"""Internal HTTP boundary; separate management/tool bearer credentials, no request logs."""
import hmac
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlsplit

from .config import LibraryError
from .retrieval import identifier

# Bounds for the lingering close in Server.shutdown_request.
LINGER_SECONDS = 1.0
LINGER_BYTES = 65536


def strict_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError()
        result[key] = value
    return result


def invalid_constant(_):
    raise ValueError()


class API:
    def __init__(self, config, storage, intake, retrieval, worker=None):
        config.validate()
        self.config, self.storage, self.intake, self.retrieval = config, storage, intake, retrieval
        self.worker = worker
        self.runtime = {'index_ready': False, 'worker_error': None,
                        'scanner_error': None, 'last_scan': None, 'last_scan_rejected': 0}

    def authorize(self, authorization, management=False):
        expected = self.config.admin_token if management else self.config.tool_token
        if not expected or not isinstance(authorization, str):
            raise LibraryError('unauthorized', 401)
        valid = hmac.compare_digest(authorization.encode(), ('Bearer ' + expected).encode())
        if not management:
            valid |= hmac.compare_digest(authorization.encode(), ('Bearer ' + self.config.admin_token).encode())
        if not valid:
            raise LibraryError('unauthorized', 401)

    def dispatch(self, method, target, headers, body):
        parsed = urlsplit(target)
        if parsed.scheme or parsed.netloc or parsed.fragment or len(target) > 4096:
            raise LibraryError('invalid_request_target')
        try:
            query = parse_qs(parsed.query, keep_blank_values=True, strict_parsing=True, max_num_fields=10)
        except ValueError:
            raise LibraryError('invalid_query_parameters') from None
        if any(len(value) != 1 for value in query.values()):
            raise LibraryError('duplicate_query_parameter')
        query = {key: value[0] for key, value in query.items()}
        path = parsed.path
        admin = query.get('admin') == 'true'
        management = (method not in ('GET', 'POST') or (method == 'POST' and path != '/v1/tools')
                      or admin or query.get('mode') == 'download')
        self.authorize(headers.get('Authorization'), management)

        def allowed(keys):
            if set(query) - set(keys):
                raise LibraryError('unknown_query_parameter')

        def json_body():
            if headers.get('Content-Type', '').split(';')[0] != 'application/json' or len(body) > 16384:
                raise LibraryError('invalid_json_body')
            try:
                value = json.loads(body, object_pairs_hook=strict_object, parse_constant=invalid_constant)
                if not isinstance(value, dict):
                    raise ValueError()
                return value
            except (ValueError, UnicodeError, RecursionError):
                raise LibraryError('invalid_json_body') from None

        if path == '/health' and method == 'GET':
            allowed(())
            return 200, {'status': 'ok', **self.runtime}, {}
        if path == '/v1/ingestion/run' and method == 'POST':
            allowed(())
            if body:
                raise LibraryError('unexpected_body')
            if self.worker is None:
                raise LibraryError('ingestion_unavailable', 503)
            return 200, self.worker.start_ingestion(), {}
        if path == '/v1/ingestion/status' and method == 'POST':
            allowed(())
            value = json_body()
            if set(value) != {'version_id', 'attempt', 'attempt_id'} or type(value['attempt']) is not int or not 1 <= value['attempt'] <= 1000000:
                raise LibraryError('invalid_ingestion_status')
            identifier(value['version_id'])
            identifier(value['attempt_id'])
            if self.worker is None:
                raise LibraryError('ingestion_unavailable', 503)
            return 200, self.worker.ingestion_status(value['version_id'], value['attempt'], value['attempt_id']), {}
        if path == '/v1/documents' and method == 'GET':
            allowed(('admin', 'limit', 'cursor', 'query'))
            if 'admin' in query and query['admin'] not in ('true', 'false'):
                raise LibraryError('invalid_admin_flag')
            return 200, self.retrieval.catalog(query.get('limit'), query.get('cursor'), query.get('query'), admin), {}
        if path == '/v1/documents' and method == 'POST':
            allowed(('filename', 'document_id'))
            if headers.get('Content-Type', '').split(';')[0] != 'application/octet-stream':
                raise LibraryError('raw_upload_required', 415)
            if query.get('document_id'):
                identifier(query['document_id'])
            result = self.intake.submit(query.get('filename'), body, document_id=query.get('document_id'))
            return 202, result, {}
        if path == '/v1/tools' and method == 'POST':
            allowed(())
            value = json_body()
            action = value.pop('action', None)
            actions = {'catalog': ({'limit', 'cursor', 'query'}, self.retrieval.catalog),
                       'search': ({'query', 'limit'}, self.retrieval.search),
                       'read': ({'document_id', 'version_id', 'offset', 'limit', 'passage_id'}, self.retrieval.read),
                       'read_full': ({'document_id', 'version_id'}, self.retrieval.read_full)}
            if not isinstance(action, str) or action not in actions or set(value) - actions[action][0]:
                raise LibraryError('invalid_tool_action_or_arguments')
            if action == 'search' and 'query' not in value or action in ('read', 'read_full') and not {'document_id', 'version_id'} <= set(value):
                raise LibraryError('missing_tool_arguments')
            return 200, actions[action][1](**value), {}
        parts = path.split('/')
        if len(parts) in (4, 5) and parts[1:3] == ['v1', 'documents']:
            doc_id = identifier(parts[3])
            if len(parts) == 4 and method == 'DELETE':
                allowed(())
                return 200, self.storage.delete(doc_id), {}
            if len(parts) == 4 and method == 'PATCH':
                allowed(())
                return 200, self.storage.patch(doc_id, json_body()), {}
            if len(parts) == 5 and parts[4] == 'retry' and method == 'POST':
                allowed(())
                if body:
                    raise LibraryError('unexpected_body')
                return 202, self.storage.retry(doc_id), {}
            if len(parts) == 5 and parts[4] == 'content' and method == 'GET':
                allowed(('version_id', 'mode', 'offset', 'limit'))
                version = identifier(query.get('version_id'))
                mode = query.get('mode', 'preview')
                if mode == 'preview':
                    return 200, self.retrieval.read(doc_id, version, query.get('offset'), query.get('limit'), describe=True), {}
                if mode == 'download':
                    data, mime, name = self.retrieval.content(doc_id, version)
                    return 200, data, {'Content-Type': mime,
                                      'Content-Disposition': "attachment; filename*=UTF-8''" + quote(name, safe='')}
                raise LibraryError('invalid_content_mode')
        raise LibraryError('route_not_found', 404)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False
    request_queue_size = 32

    def __init__(self, address, api):
        self.api = api
        self.slots = threading.BoundedSemaphore(16)
        # Raw-body aggregate, independent of the per-file limit. Chunk assembly
        # can briefly double this amount; leave room under the 512 MiB service cap.
        self.body_limit = 64 * 1024 * 1024
        self.body_bytes = 0
        self.body_lock = threading.Lock()
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            super().shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def shutdown_request(self, request):
        # Lingering close. An error response can be sent before the request body is read
        # (duplicate headers, too large, unauthenticated). Closing a socket with unread
        # input makes the kernel send a reset, and the client can then lose the response
        # it has not read yet. Half-close first, then discard a bounded amount of input.
        try:
            request.shutdown(socket.SHUT_WR)
            deadline, drained = time.monotonic() + LINGER_SECONDS, 0
            while drained < LINGER_BYTES:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                request.settimeout(remaining)
                data = request.recv(min(16384, LINGER_BYTES - drained))
                if not data:
                    break
                drained += len(data)
        except OSError:
            pass
        self.close_request(request)

    def handle_error(self, request, client_address):
        pass  # Do not emit exceptions containing request headers, document text or tokens.


class Handler(BaseHTTPRequestHandler):
    server_version = 'DocumentLibrary'
    sys_version = ''

    def log_message(self, *args):
        pass

    def setup(self):
        self.request.settimeout(self.server.api.config.http_timeout)
        super().setup()

    def handle_one_request(self):
        # BaseHTTPRequestHandler's header reads only have an idle timeout. Bound both total
        # header bytes and wall time, including the initial request line, before base parsing.
        original = self.rfile
        self.rfile = HeaderReader(original, self.connection, self.server.api.config.http_timeout)
        try:
            super().handle_one_request()
        except LibraryError as error:
            self.requestline, self.request_version, self.command = '', 'HTTP/1.0', None
            self.respond(error.status, {'error': error.code}, {})
        finally:
            self.rfile = original

    def send_error(self, code, message=None, explain=None):
        self.respond(code, {'error': 'invalid_http_request'}, {})

    def respond(self, status, value, headers):
        raw = value if isinstance(value, bytes) else json.dumps(value, allow_nan=False, ensure_ascii=False).encode()
        cap = (4 * 1024 * 1024 if isinstance(value, dict) and value.get('completeness') is True
               else max(self.server.api.config.max_bytes, 1024 * 1024))
        if len(raw) > cap:
            status, raw, headers = 500, b'{"error":"response_limit_exceeded"}', {}
        self.send_response(status)
        self.send_header('Content-Type', headers.get('Content-Type', 'application/json; charset=utf-8'))
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Connection', 'close')
        for key, value in headers.items():
            if key != 'Content-Type':
                self.send_header(key, value)
        self.end_headers()
        self.wfile.write(raw)
        self.close_connection = True

    def execute(self):
        if isinstance(self.rfile, HeaderReader):
            self.rfile = self.rfile.stream
        admitted, body, chunks = 0, None, []
        try:
            if len(str(self.headers)) > 16384 or len(self.path) > 4096:
                raise LibraryError('headers_or_target_too_large', 431)
            for key in ('Authorization', 'Content-Length', 'Content-Type', 'Transfer-Encoding'):
                if len(self.headers.get_all(key, [])) > 1:
                    raise LibraryError('duplicate_header')
            # Authenticate before reading any body; final route-level auth is stricter.
            self.server.api.authorize(self.headers.get('Authorization'))
            if self.headers.get('Transfer-Encoding'):
                raise LibraryError('chunked_upload_not_supported', 411)
            length = self.headers.get('Content-Length', '0')
            if not length.isdigit() or len(length) > 10:
                raise LibraryError('invalid_content_length')
            length = int(length)
            cap = self.server.api.config.max_bytes if self.command == 'POST' and urlsplit(self.path).path == '/v1/documents' else 16384
            if length > cap:
                raise LibraryError('request_too_large', 413)
            if self.command in ('POST', 'PATCH') and self.headers.get('Content-Length') is None:
                raise LibraryError('content_length_required', 411)
            if self.command in ('GET', 'DELETE') and length:
                raise LibraryError('unexpected_body')
            with self.server.body_lock:
                if self.server.body_bytes + length > self.server.body_limit:
                    raise LibraryError('body_capacity_exceeded', 503)
                self.server.body_bytes += length
                admitted = length
            remaining, chunks = length, []
            deadline = time.monotonic() + self.server.api.config.http_timeout
            while remaining:
                timeout = deadline - time.monotonic()
                if timeout <= 0:
                    raise LibraryError('request_timeout', 408)
                self.connection.settimeout(timeout)
                data = self.rfile.read1(min(65536, remaining))
                if not data:
                    raise LibraryError('truncated_request')
                chunks.append(data)
                remaining -= len(data)
            body = b''.join(chunks)
            chunks.clear()
            status, value, headers = self.server.api.dispatch(self.command, self.path, self.headers, body)
            self.respond(status, value, headers)
        except LibraryError as error:
            self.respond(error.status, {'error': error.code, **error.details}, {})
        except (TimeoutError, socket.timeout):
            self.respond(408, {'error': 'request_timeout'}, {})
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception:
            self.respond(500, {'error': 'internal_error'}, {})
        finally:
            # Hold admission through intake/dispatch and response, including all
            # timeout, truncated-body, processing and disconnected-client paths.
            body = None
            chunks.clear()
            with self.server.body_lock:
                self.server.body_bytes -= admitted

    do_GET = execute
    do_POST = execute
    do_PATCH = execute
    do_DELETE = execute


class HeaderReader:
    def __init__(self, stream, connection, timeout):
        self.stream, self.connection = stream, connection
        self.deadline = time.monotonic() + timeout
        self.total = 0

    def readline(self, limit=-1):
        result = bytearray()
        while limit < 0 or len(result) < limit:
            remaining = self.deadline - time.monotonic()
            if remaining <= 0:
                raise LibraryError('request_timeout', 408)
            self.connection.settimeout(remaining)
            char = self.stream.read1(1)
            if not char:
                break
            result.extend(char)
            self.total += 1
            if self.total > 16384:
                raise LibraryError('headers_or_target_too_large', 431)
            if char == b'\n':
                break
        return bytes(result)

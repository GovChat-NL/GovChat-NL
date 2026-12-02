"""Bounded internal HTTP only: no redirects, proxy environment, or body logging."""
import http.client
import json
import socket
import threading
import time
from urllib.parse import urlsplit

from .config import LibraryError


class Transport:
    def __init__(self, timeout):
        self.timeout = timeout

    def request(self, url, method='GET', data=None, headers=None, limit=2 * 1024 * 1024):
        parsed = urlsplit(url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            raise LibraryError('invalid_internal_endpoint', 503)
        headers = {'Accept-Encoding': 'identity', **(headers or {})}
        if isinstance(data, dict):
            data = json.dumps(data, allow_nan=False, ensure_ascii=False).encode()
            headers['Content-Type'] = 'application/json'
        connection = (http.client.HTTPSConnection if parsed.scheme == 'https' else http.client.HTTPConnection)(
            parsed.hostname, parsed.port, timeout=self.timeout)
        deadline = time.monotonic() + self.timeout
        expired = threading.Event()
        holder = []

        def abort():
            expired.set()
            response = holder[0] if holder else None
            sock = connection.sock or getattr(getattr(getattr(response, 'fp', None), 'raw', None), '_sock', None)
            if sock:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

        timer = threading.Timer(self.timeout, abort)
        timer.daemon = True
        timer.start()
        try:
            connection.request(method, parsed.path + ('?' + parsed.query if parsed.query else ''), data, headers)
            response = connection.getresponse()
            holder.append(response)
            if expired.is_set():
                raise LibraryError('upstream_timeout', 504)
            if not 200 <= response.status < 300:
                # Never include upstream error bodies: they may echo content or secrets.
                raise LibraryError('upstream_http_error', 502)
            if response.getheader('Content-Encoding', 'identity').lower() != 'identity':
                raise LibraryError('upstream_encoding_not_allowed', 502)
            length = response.getheader('Content-Length')
            if length is not None and (not length.isdigit() or int(length) > limit):
                raise LibraryError('upstream_output_too_large', 502)
            chunks, total = [], 0
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise LibraryError('upstream_timeout', 504)
                # read1 performs at most one underlying read (slow trickle cannot reset deadline).
                sock = connection.sock or getattr(getattr(response.fp, 'raw', None), '_sock', None)
                if sock:
                    sock.settimeout(remaining)
                chunk = response.read1(min(65536, limit + 1 - total))
                if expired.is_set() or time.monotonic() >= deadline:
                    raise LibraryError('upstream_timeout', 504)
                if not chunk:
                    break
                total += len(chunk)
                if total > limit:
                    raise LibraryError('upstream_output_too_large', 502)
                chunks.append(chunk)
            if length is not None and total != int(length):
                raise LibraryError('upstream_truncated_response', 502)
            return b''.join(chunks)
        except (TimeoutError, socket.timeout):
            raise LibraryError('upstream_timeout', 504) from None
        except (OSError, http.client.HTTPException, ValueError):
            if expired.is_set():
                raise LibraryError('upstream_timeout', 504) from None
            raise LibraryError('upstream_unavailable', 502) from None
        finally:
            timer.cancel()
            if holder:
                holder[0].close()
            connection.close()

    def json(self, *args, **kwargs):
        try:
            result = json.loads(self.request(*args, **kwargs))
            if not isinstance(result, dict):
                raise ValueError()
            return result
        except (ValueError, UnicodeError, RecursionError):
            raise LibraryError('invalid_upstream_response', 502) from None

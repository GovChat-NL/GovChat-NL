import signal
import threading
import time

from .api import API, Server
from .config import Config, LibraryError
from .extraction import Extraction
from .index import Index
from .intake import Intake
from .retrieval import Retrieval
from .scanner import Scanner
from .storage import Storage
from .transport import Transport
from .worker import Worker


def main():
    config = Config.from_env()
    storage = Storage(config)
    intake = Intake(storage)
    transport = Transport(config.http_timeout)
    index = Index(config, transport)
    scanner = Scanner(storage, intake)
    worker = Worker(storage, Extraction(config, transport), index)
    server = Server(('0.0.0.0', 8090), API(config, storage, intake, Retrieval(storage, index), worker))
    stop = threading.Event()

    def work():
        ready = False
        while not stop.is_set():
            try:
                if not ready:
                    index.ensure()
                    ready = True
                    server.api.runtime['index_ready'] = True
                # Ingestion is exclusively claimed by scheduled n8n calls; local work
                # retains asynchronous revocation cleanup even when n8n is unavailable.
                busy = worker.cleanup_once()
                server.api.runtime['worker_error'] = None
                if not busy:
                    stop.wait(1)
            except Exception as error:
                # No exception bodies, request data, document text, or secrets in logs.
                server.api.runtime['worker_error'] = error.code if isinstance(error, LibraryError) else 'worker_unavailable'
                stop.wait(5)

    def scan():
        next_sweep = 0
        while not stop.is_set():
            try:
                outcome = scanner.scan()
                server.api.runtime.update(last_scan=time.time(), last_scan_rejected=outcome['rejected'], scanner_error=None)
                if time.monotonic() >= next_sweep:
                    storage.sweep_orphans()
                    next_sweep = time.monotonic() + 3600
            except Exception as error:
                server.api.runtime['scanner_error'] = error.code if isinstance(error, LibraryError) else 'scanner_unavailable'
            stop.wait(config.scan_seconds)

    def shutdown(*_):
        stop.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    threads = [threading.Thread(target=target, daemon=True) for target in (work, scan)]
    for thread in threads:
        thread.start()
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        stop.set()
        server.server_close()
        for thread in threads:
            thread.join(timeout=5)
        # Any interrupted task is recovered through its durable lease on restart.


if __name__ == '__main__':
    main()

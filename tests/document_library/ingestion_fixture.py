"""Synthetic loopback backend for Node gateway/n8n-code integration, no live providers."""
import json
import sys
import threading
from pathlib import Path

from helpers import Config, FakeIndex, Parser
from document_library.api import API, Server
from document_library.intake import Intake
from document_library.retrieval import Retrieval
from document_library.scanner import Scanner
from document_library.storage import Storage
from document_library.worker import Worker

root = Path(sys.argv[1])
config = Config(data_dir=root / 'data', watch_dir=root / 'watch', stable_seconds=0,
                admin_token='a' * 40, tool_token='t' * 40, litellm_token='synthetic-backend-model-key',
                summary_url=sys.argv[2], summary_model='synthetic-summary', dimensions=3)
storage = Storage(config)
intake, index = Intake(storage), FakeIndex()
worker = Worker(storage, Parser(), index)
scanner = Scanner(storage, intake)
server = Server(('127.0.0.1', 0), API(config, storage, intake, Retrieval(storage, index), worker))
stop = threading.Event()


def scan():
    while not stop.is_set():
        scanner.scan()
        worker.cleanup_once()
        stop.wait(.05)


threading.Thread(target=scan, daemon=True).start()
threading.Thread(target=server.serve_forever, daemon=True).start()
print(json.dumps({'port': server.server_port}), flush=True)
sys.stdin.read()
stop.set()
server.shutdown()
server.server_close()

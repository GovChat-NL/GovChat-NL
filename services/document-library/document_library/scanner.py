"""A flat, read-only watched directory. Durable stable observations; no recursive traversal."""
import json
import os
import stat
import time
from pathlib import Path

from .config import LibraryError
from .intake import filename


def signature(info):
    # On Windows path stat and fstat expose different meanings for ctime after writes.
    # Linux retains ctime for strong race detection; both platforms compare identity/size/mtime.
    return json.dumps([info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns,
                       info.st_ctime_ns if os.name != 'nt' else None])


class Scanner:
    def __init__(self, storage, intake):
        self.storage, self.intake, self.config = storage, intake, storage.config
        self.root = Path(self.config.watch_dir) if self.config.watch_dir else None
        if self.root and (self.root.is_symlink() or any(p.is_symlink() for p in self.root.parents)):
            raise LibraryError('unsafe_watch_directory', 503)

    def read(self, name, observed):
        filename(name)
        path = self.root / name
        if path.is_symlink() or self.root.is_symlink():
            raise LibraryError('unsafe_watch_file')
        # Pin directory and open relative to it on Linux; O_NOFOLLOW rejects replacement links.
        root_fd = None
        try:
            if os.name != 'nt':
                root_fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=root_fd)
            else:
                fd = os.open(path, os.O_RDONLY | os.O_BINARY)
            with os.fdopen(fd, 'rb') as stream:
                before = os.fstat(stream.fileno())
                if (not stat.S_ISREG(before.st_mode) or signature(before) != observed
                        or before.st_size > self.config.max_bytes):
                    raise LibraryError('unstable_or_unsafe_watch_file')
                data = stream.read(self.config.max_bytes + 1)
                if (signature(os.fstat(stream.fileno())) != observed
                        or path.is_symlink() or signature(path.stat(follow_symlinks=False)) != observed):
                    raise LibraryError('unstable_or_unsafe_watch_file')
                return data
        finally:
            if root_fd is not None:
                os.close(root_fd)

    def scan(self):
        if not self.root:
            return {'submitted': 0, 'rejected': 0}
        if self.root.is_symlink() or any(p.is_symlink() for p in self.root.parents):
            raise LibraryError('unsafe_watch_directory', 503)
        # An inaccessible/missing mount never looks like an empty authoritative directory.
        try:
            with os.scandir(self.root) as entries:
                snapshot = []
                for entry in entries:
                    if len(snapshot) >= self.config.max_watch_entries:
                        raise LibraryError('watch_entry_limit', 503)
                    snapshot.append(entry)
        except OSError:
            raise LibraryError('watch_directory_unavailable', 503) from None
        present, submitted, rejected = set(), 0, 0
        now = time.time()
        for entry in snapshot:
            source = 'watch:' + entry.name
            present.add(source)
            try:
                filename(entry.name)
                # Windows DirEntry.stat may return st_dev/st_ino=0; a fresh path stat
                # provides the real identity for subsequent descriptor revalidation.
                info = (self.root / entry.name).stat(follow_symlinks=False)
                if entry.is_symlink() or not stat.S_ISREG(info.st_mode):
                    raise LibraryError('unsafe_watch_file')
                if info.st_size > self.config.max_bytes:
                    raise LibraryError('document_too_large', 413)
                sig = signature(info)
                with self.storage.transaction() as db:
                    row = db.execute('SELECT * FROM observations WHERE source=?', (source,)).fetchone()
                    if not row or row['signature'] != sig:
                        db.execute('INSERT OR REPLACE INTO observations VALUES (?,?,?)', (source, sig, now))
                        continue
                    if now - row['stable_since'] < self.config.stable_seconds:
                        continue
                result = self.intake.submit(entry.name, self.read(entry.name, sig), source=source)
                submitted += not result['duplicate']
            except (LibraryError, OSError):
                rejected += 1
        with self.storage.connect() as db:
            removed = [r['id'] for r in db.execute("SELECT id,source FROM documents WHERE source LIKE 'watch:%' AND deleted=0")
                       if r['source'] not in present]
        for document_id in removed:
            self.storage.delete(document_id)
        with self.storage.transaction() as db:
            for row in db.execute('SELECT source FROM observations').fetchall():
                if row['source'] not in present:
                    db.execute('DELETE FROM observations WHERE source=?', (row['source'],))
        return {'submitted': submitted, 'rejected': rejected}

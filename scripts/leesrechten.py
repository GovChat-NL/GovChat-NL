#!/usr/bin/env python3
"""Makes the files git tracks readable for the users inside the containers.

  python3 scripts/leesrechten.py --check   exit 0 if all is readable, 1 if not
  python3 scripts/leesrechten.py           add the missing read (and search) bits

A server that checks out or pulls the repository with a strict umask (077) gets
files with mode 600 and directories with mode 700. Compose mounts many of those
files into containers that run as another user (nginx, node, n8n), which then
cannot read them: the proxy answers 403 for the overlay and LibreChat cannot load
its scripts. This script only adds read permission for everyone to tracked files,
execute permission where the owner already has it, and read and search permission
to the directories that contain them. It never removes a permission, never follows
a symbolic link and never touches untracked files such as .env.

Before changing anything it writes the old modes to .leesrechten-voor.<time>.txt
in the repository, so the change can be undone with that list.
"""

import argparse
import os
import pathlib
import stat
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
FILE_READ = stat.S_IRGRP | stat.S_IROTH
DIR_BITS = stat.S_IRGRP | stat.S_IXGRP | stat.S_IROTH | stat.S_IXOTH
EXEC_BITS = stat.S_IXGRP | stat.S_IXOTH


def tracked(root):
    result = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], capture_output=True, check=True)
    return [name for name in result.stdout.decode("utf-8", "surrogateescape").split("\0") if name]


def wanted(mode):
    """The mode a path should have, or None when it is fine as it is."""
    if stat.S_ISDIR(mode):
        new = mode | DIR_BITS
    elif stat.S_ISREG(mode):
        new = mode | FILE_READ | (EXEC_BITS if mode & stat.S_IXUSR else 0)
    else:
        return None
    return None if new == mode else new


def problems(root):
    """(path, old mode, new mode) for every tracked file or parent directory that is not readable enough."""
    root = pathlib.Path(root)
    found, seen = [], set()
    for name in tracked(root):
        parts = pathlib.PurePosixPath(name).parts
        candidates = [root] + [root.joinpath(*parts[:i]) for i in range(1, len(parts) + 1)]
        for path in candidates:
            if path in seen:
                continue
            seen.add(path)
            try:
                mode = os.lstat(path).st_mode
            except FileNotFoundError:
                continue
            new = wanted(mode)
            if new is not None:
                found.append((path, stat.S_IMODE(mode), stat.S_IMODE(new)))
    return found


def main(argv=None, root=ROOT):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="niets wijzigen, alleen controleren")
    args = parser.parse_args(argv)
    root = pathlib.Path(root)
    try:
        found = problems(root)
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"Fout: controleren mislukt: {error}", file=sys.stderr)
        return 2
    blocked = [parent for parent in root.resolve().parents if not os.stat(parent).st_mode & stat.S_IXOTH]
    for parent in blocked:
        print(f"Let op: de bovenliggende map {parent} is niet doorzoekbaar voor andere gebruikers; "
              "containers kunnen dan geen bestanden uit de repository lezen. Dit script past die map niet aan.")
    if args.check:
        if found:
            print(f"{len(found)} bestanden of mappen van de repository zijn niet leesbaar voor de containers.")
            for path, old, new in found[:10]:
                print(f"  {path.relative_to(root) if path != root else '.'}  {old:o} -> {new:o}")
            return 1
        print("Alle bestanden van de repository zijn leesbaar voor de containers.")
        return 0
    if not found:
        print("Niets te doen.")
        return 0
    backup = root / f".leesrechten-voor.{time.strftime('%Y%m%d-%H%M%S')}.txt"
    backup.write_text("".join(f"{old:o}\t{path.relative_to(root) if path != root else '.'}\n" for path, old, _ in found), encoding="utf-8")
    failed = 0
    for path, _, new in found:
        try:
            os.chmod(path, new, follow_symlinks=False)
        except NotImplementedError:
            os.chmod(path, new)
        except PermissionError:
            failed += 1
    if failed:
        print(f"Fout: {failed} bestanden konden niet worden aangepast. Draai dit als de eigenaar van de bestanden (vaak met sudo).", file=sys.stderr)
        return 2
    print(f"{len(found)} bestanden en mappen leesbaar gemaakt. Oude rechten staan in {backup.name}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

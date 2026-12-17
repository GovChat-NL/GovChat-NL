#!/usr/bin/env python3
"""Hersteltest: back-up maken, alles weggooien, terugzetten en controleren.

Start een kleine wegwerpinstallatie met de echte Compose-bestanden en
verzonnen gegevens in elke opslag (MongoDB, de PostgreSQL-databases, Qdrant
en de bestandsmappen), maakt met `scripts/backup.py` een back-up, verwijdert
alle containers, volumes en mappen, zet de back-up terug en controleert dat
alles er weer is, met dezelfde eigenaar en rechten. Daarna volgen een
beschadigde back-up (moet worden geweigerd) en een tweede herstel bovenop een
installatie met andere gegevens (die moeten verdwijnen).

    python3 tests/herstel/hersteltest.py      # vraagt Docker; ruimt zelf op

Zie docs/back-up-en-herstel.md.
"""
from __future__ import annotations

import json
import os
import secrets
import shlex
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
PROJECT = "govchat-herstel"
QDRANT_PORT = os.environ.get("HERSTEL_QDRANT_PORT", "16333")
DATABASES = ["mongodb", "n8n-postgres", "litellm-postgres", "pgvector"]
SERVICES = [*DATABASES, "qdrant", "meilisearch", "redis"]
PG = ["n8n-postgres", "litellm-postgres", "pgvector"]
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import backup  # noqa: E402


def work_dir() -> Path:
    base = os.environ.get("RUNNER_TEMP") or os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(os.environ.get("HERSTEL_WORK_DIR") or Path(base) / "govchat-herstel")


WORK = work_dir()
ENV_FILE = WORK / "herstel.env"
DATA_ROOT = WORK / "data"
BACKUPS = WORK / "backups"
COMPOSE = (f"docker compose -p {PROJECT} --env-file .env.example --env-file {shlex.quote(str(ENV_FILE))} "
           f"-f docker-compose.yml -f tests/herstel/docker-compose.herstel.yml --profile admin-overlay --profile rag")
# backup.Stack() in deze test moet dezelfde installatie zien als scripts/backup.py.
os.environ["COMPOSE"] = COMPOSE


def sh(args: list[str], *, input_text: str | None = None, check: bool = True, env: dict | None = None) -> str:
    result = subprocess.run(args, cwd=REPO_ROOT, input=input_text, capture_output=True, text=True,
                            env={**os.environ, **(env or {})})
    if check and result.returncode != 0:
        raise AssertionError(f"{shlex.join(args)[:200]} mislukte:\n{result.stdout[-2000:]}\n{result.stderr[-2000:]}")
    return result.stdout + (result.stderr if not check else "")


def compose(*args: str, **kwargs) -> str:
    return sh([*shlex.split(COMPOSE), *args], **kwargs)


def backup_cli(*args: str, check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "COMPOSE": COMPOSE, "GOVCHAT_BACKUP_DIR": str(BACKUPS), "GOVCHAT_BACKUP_KEEP": "2",
           "GOVCHAT_BACKUP_GPG_RECIPIENT": ""}
    result = subprocess.run([sys.executable, "scripts/backup.py", *args], cwd=REPO_ROOT, env=env, capture_output=True, text=True)
    print(result.stdout.rstrip())
    if check and result.returncode != 0:
        raise AssertionError(f"backup.py {' '.join(args)} mislukte: {result.stderr.strip()}")
    return result


def make_env() -> None:
    WORK.mkdir(parents=True, exist_ok=True, mode=0o700)
    sh(["node", "tests/e2e/make-env.js", str(ENV_FILE), str(DATA_ROOT)])
    with ENV_FILE.open("a", encoding="utf-8") as handle:
        handle.write(f"POSTGRES_PASSWORD='{secrets.token_hex(16)}'\n")


def wipe() -> None:
    """Gooit de hele installatie weg, zoals een kapotte of nieuwe server."""
    if ENV_FILE.exists():
        compose("down", "--volumes", "--remove-orphans", check=False)
    for name in sh(["docker", "volume", "ls", "-q", "--filter", f"label=com.docker.compose.project={PROJECT}"]).split():
        sh(["docker", "volume", "rm", "-f", name], check=False)
    if DATA_ROOT.exists():
        sh(["docker", "run", "--rm", "-v", f"{WORK}:/work", "postgres:16-alpine", "rm", "-rf", "/work/data"])


# --------------------------------------------------------------------------- #
# Verzonnen gegevens
# --------------------------------------------------------------------------- #

def mongo(script: str) -> str:
    return compose("exec", "-T", "mongodb", "sh", "-c",
                   'mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" '
                   '--authenticationDatabase admin LibreChat --eval "$0"', script).strip()


def psql(service: str, sql: str) -> str:
    return compose("exec", "-T", service, "sh", "-c",
                   'psql -v ON_ERROR_STOP=1 -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$0"', sql).strip()


def qdrant(method: str, path: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(f"http://127.0.0.1:{QDRANT_PORT}{path}", method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.loads(response.read())


def wait_qdrant() -> None:
    for _ in range(60):
        try:
            qdrant("GET", "/collections")
            return
        except OSError:
            time.sleep(1)
    raise AssertionError("Qdrant kwam niet op")


def file_parts(stack: backup.Stack) -> list[tuple[backup.Files, str, str]]:
    found = []
    for item in [*backup.FILES, *backup.CACHES]:
        mount = stack.mount(item.service, item.target) if stack.has(item.service) else None
        if mount:
            found.append((item, *mount))
    return found


def in_dir(source: str, script: str) -> str:
    return sh(["docker", "run", "--rm", "-v", f"{source}:/doel", "--entrypoint", "sh", "postgres:16-alpine", "-c", script]).strip()


def plant(marker: str) -> dict:
    """Zet in elke opslag een herkenbare verzonnen waarde en geeft terug wat er terug moet komen."""
    mongo(f"db.conversations.insertOne({{conversationId: '{marker}', title: 'Verzonnen testgesprek', user: 'herstel'}});"
          f"db.users.insertOne({{email: 'herstel-{marker[:8]}@example.test', name: 'Verzonnen Gebruiker'}})")
    for service in PG:
        psql(service, f"CREATE TABLE IF NOT EXISTS herstel_marker (waarde text); INSERT INTO herstel_marker VALUES ('{marker}')")
    wait_qdrant()
    qdrant("PUT", "/collections/herstel", {"vectors": {"size": 4, "distance": "Cosine"}})
    qdrant("PUT", "/collections/herstel/points?wait=true", {"points": [
        {"id": i, "vector": [0.1 * i, 0.2, 0.3, 0.4], "payload": {"marker": marker}} for i in range(1, 4)]})

    stack = backup.Stack()
    expected_files = {}
    for item, source, kind in file_parts(stack):
        backup.ensure_source(stack, source, kind)
        if item in backup.CACHES:
            # Moet na herstel weg zijn: afgeleide gegevens worden leeggemaakt.
            in_dir(source, f"echo oud > /doel/verouderd-{marker}.txt")
            continue
        if item.stop:  # Qdrant: de collectie is de controle; de map is van de draaiende dienst.
            continue
        in_dir(source, f"mkdir -p /doel/sub && echo '{marker}' > /doel/sub/herstel.txt && "
                       "chown -R 1000:1000 /doel/sub && chmod 640 /doel/sub/herstel.txt && chmod 750 /doel/sub")
        expected_files[item.name] = (source, f"1000:1000 640 {marker}")
    return expected_files


def snapshot_files(expected: dict) -> dict:
    return {name: in_dir(source, 'f=/doel/sub/herstel.txt; [ -f "$f" ] && printf "%s %s %s" "$(stat -c %u:%g "$f")" '
                                 '"$(stat -c %a "$f")" "$(cat "$f")" || echo ontbreekt')
            for name, (source, _) in expected.items()}


def check(marker: str, expected_files: dict, failures: list[str], label: str) -> None:
    def expect(ok: bool, what: str) -> None:
        print(f"  {'geslaagd' if ok else 'MISLUKT '}  {what}")
        if not ok:
            failures.append(f"{label}: {what}")

    found = mongo(f"db.conversations.countDocuments({{conversationId: '{marker}'}})")
    expect(found == "1", f"MongoDB: verzonnen gesprek terug ({found})")
    for service in PG:
        value = psql(service, "SELECT string_agg(waarde, ',') FROM herstel_marker")
        expect(value == marker, f"{service}: markeringsrij terug ({value or 'leeg'})")
    compose("up", "-d", "--wait", "qdrant")
    wait_qdrant()
    try:
        count = qdrant("POST", "/collections/herstel/points/count", {"exact": True})["result"]["count"]
    except OSError as error:
        count = f"fout: {error}"
    expect(count == 3, f"Qdrant: 3 punten in de collectie ({count})")
    for name, value in snapshot_files(expected_files).items():
        expect(value == expected_files[name][1], f"bestanden {name}: inhoud, eigenaar en rechten ({value})")
    stack = backup.Stack()
    for item, source, kind in file_parts(stack):
        if item in backup.CACHES and backup.source_exists(source, kind):
            leftover = in_dir(source, "ls /doel | grep -c '^verouderd-' || true")
            expect(leftover == "0", f"{item.name}: leeggemaakt")


def main() -> int:
    failures: list[str] = []
    wipe()
    make_env()
    try:
        print("1. Kleine installatie starten met verzonnen gegevens")
        compose("up", "-d", "--wait", *SERVICES)
        marker = f"herstel-{secrets.token_hex(8)}"
        expected = plant(marker)
        print(f"   {len(expected)} bestandsmappen, {len(PG)} PostgreSQL-databases, MongoDB en Qdrant gevuld")

        print("2. Back-up maken")
        backup_cli("maken")
        archives = backup.archives(BACKUPS)
        assert len(archives) == 1, f"verwacht één back-up, gevonden: {archives}"
        archive = archives[0]
        backup_cli("controleren", str(archive))

        print("3. Beschadigde back-up moet worden geweigerd")
        broken = BACKUPS / "beschadigd.tar"
        data = bytearray(archive.read_bytes())
        data[len(data) // 2] ^= 0xFF
        broken.write_bytes(bytes(data))
        result = backup_cli("controleren", str(broken), check=False)
        if result.returncode == 0:
            failures.append("een beschadigde back-up werd geaccepteerd")
        else:
            print(f"  geslaagd  beschadigde back-up geweigerd: {result.stderr.strip()}")
        broken.unlink()

        print("4. Alles weggooien, zoals bij een nieuwe server")
        wipe()
        print("5. Back-up terugzetten")
        backup_cli("terugzetten", str(archive), "--ja", "--niet-starten")
        print("6. Controleren")
        check(marker, expected, failures, "herstel op een lege server")

        print("7. Andere gegevens toevoegen en dezelfde back-up opnieuw terugzetten")
        other = f"anders-{secrets.token_hex(8)}"
        mongo(f"db.conversations.insertOne({{conversationId: '{other}'}})")
        for service in PG:
            psql(service, f"INSERT INTO herstel_marker VALUES ('{other}')")
        qdrant("PUT", "/collections/later", {"vectors": {"size": 4, "distance": "Cosine"}})
        compose("up", "-d", "--wait", *SERVICES)
        backup_cli("terugzetten", str(archive), "--ja", "--niet-starten")
        check(marker, expected, failures, "herstel over een bestaande installatie")
        gone = mongo(f"db.conversations.countDocuments({{conversationId: '{other}'}})")
        if gone != "0":
            failures.append("een gesprek van na de back-up bleef staan")
        collections = [c["name"] for c in qdrant("GET", "/collections")["result"]["collections"]]
        if "later" in collections:
            failures.append("een Qdrant-collectie van na de back-up bleef staan")
    finally:
        if os.environ.get("HERSTEL_KEEP") != "true":
            wipe()
            sh(["rm", "-rf", str(BACKUPS), str(ENV_FILE)], check=False)
    if failures:
        print("\nHersteltest MISLUKT:\n- " + "\n- ".join(failures))
        return 1
    print("\nHersteltest geslaagd: alle gegevens kwamen terug.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

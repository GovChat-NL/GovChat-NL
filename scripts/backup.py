#!/usr/bin/env python3
"""Back-up en herstel van een complete GovChat-NL-installatie.

    python3 scripts/backup.py maken                  # make backup
    python3 scripts/backup.py terugzetten <bestand>  # make restore BACKUP=<bestand>
    python3 scripts/backup.py controleren <bestand>  # alleen controleren, niets wijzigen

Zie docs/back-up-en-herstel.md. Het script gebruikt alleen Docker en de
standaardbibliotheek van Python. Het leest welke diensten en mappen de server
gebruikt uit `docker compose config`, dus uit dezelfde COMPOSE_FILE en
COMPOSE_PROFILES als de stack zelf.

Wat erin zit:
- databases als dump, gemaakt terwijl de stack draait: MongoDB (gesprekken,
  gebruikers), de PostgreSQL-databases van n8n en LiteLLM, en pgvector als die aan staat;
- bestanden: uploads, afbeeldingen, de opslag van het beheerpaneel, de map van
  n8n, Qdrant (ligt daarvoor enkele seconden stil) en de status van de
  OpenBesluitvorming-import en de documentbibliotheek als die aan staan;
- de serverinstellingen `.env` en `docker-compose.local.yml`.

Niet erin: de zoekindex van Meilisearch en de cache van Redis. Die worden bij
herstel leeggemaakt en bouwen zichzelf opnieuw op. Logboeken gaan ook niet mee.
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
FORMAT = 1
PREFIX = "govchat-backup-"
STATUS_FILE = "backup-status.json"
SETTINGS_FILES = (".env", "docker-compose.local.yml")
DEFAULT_KEEP = 7


@dataclass(frozen=True)
class Database:
    name: str
    kind: str  # mongo of postgres
    service: str
    description: str


@dataclass(frozen=True)
class Files:
    name: str
    service: str
    target: str
    description: str
    stop: bool = False


DATABASES = (
    Database("mongodb", "mongo", "mongodb", "gesprekken, gebruikers en instellingen van LibreChat"),
    Database("n8n-database", "postgres", "n8n-postgres", "workflows en uitvoeringen van n8n"),
    Database("litellm-database", "postgres", "litellm-postgres", "sleutels, budgetten en modellen van LiteLLM"),
    Database("rag-database", "postgres", "pgvector", "vectoren van bijlagen in de chat (RAG)"),
    Database("projecten-database", "postgres", "projects-pgvector", "vectoren van projecten"),
)

FILES = (
    Files("uploads", "librechat", "/app/uploads", "geüploade bestanden"),
    Files("afbeeldingen", "librechat", "/app/client/public/images", "afbeeldingen en avatars"),
    Files("beheerpaneel", "govchat-overlay-admin", "/data", "instellingen en gegevens van het beheerpaneel"),
    Files("beheerpaneel-publicatie", "govchat-overlay-admin", "/publish", "gepubliceerde instellingen van het beheerpaneel"),
    Files("archief", "govchat-overlay-admin", "/archief", "bewaartermijnen en verantwoording van vernietiging (docs/archief.md)"),
    Files("n8n-bestanden", "n8n", "/home/node/.n8n", "instellingen en bestanden van n8n"),
    Files("qdrant", "qdrant", "/qdrant/storage", "kennisbank en raadsinformatie (Qdrant)", stop=True),
    Files("openbesluitvorming-status", "openbesluitvorming-ingest", "/state", "voortgang van de OpenBesluitvorming-import"),
    Files("documentbibliotheek", "document-library", "/data", "documentbibliotheek"),
)

# Afgeleide gegevens: bij herstel leeg, ze bouwen zichzelf opnieuw op.
CACHES = (
    Files("zoekindex", "meilisearch", "/meili_data", "zoekindex (Meilisearch)"),
    Files("cache", "redis", "/data", "sessies en cache (Redis)"),
)


class Fout(Exception):
    """Een fout die de beheerder zelf kan oplossen; de melding zegt hoe."""


# --------------------------------------------------------------------------- #
# Instellingen
# --------------------------------------------------------------------------- #

def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if value[:1] in ("'", '"') and value.find(value[0], 1) > 0:
            # Tussen aanhalingstekens; wat na het sluitende teken komt is commentaar.
            value = value[1:value.find(value[0], 1)]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        values[key] = value
    return values


def setting(name: str, env_file: dict[str, str], default: str = "") -> str:
    """De omgeving wint van .env, net als bij Docker Compose."""
    value = os.environ.get(name)
    if value is None:
        value = env_file.get(name, "")
    return value.strip() or default


def settings() -> dict[str, object]:
    env_file = read_env_file(REPO_ROOT / ".env")
    data_root = setting("GOVCHAT_DATA_ROOT", env_file, "/opt/librechat")
    target = Path(setting("GOVCHAT_BACKUP_DIR", env_file, str(Path(data_root) / "backups"))).expanduser()
    keep_raw = setting("GOVCHAT_BACKUP_KEEP", env_file, str(DEFAULT_KEEP))
    if not re.fullmatch(r"\d{1,4}", keep_raw):
        raise Fout(f"GOVCHAT_BACKUP_KEEP moet een heel getal zijn (0 = nooit opruimen), niet {keep_raw!r}")
    return {
        "dir": target,
        "keep": int(keep_raw),
        "recipient": setting("GOVCHAT_BACKUP_GPG_RECIPIENT", env_file),
    }


def version() -> str:
    try:
        return (REPO_ROOT / "VERSION").read_text(encoding="utf-8").strip() or "onbekend"
    except OSError:
        return "onbekend"


# --------------------------------------------------------------------------- #
# Docker
# --------------------------------------------------------------------------- #

def compose_cmd() -> list[str]:
    return shlex.split(os.environ.get("COMPOSE") or "docker compose")


def run(args: list[str], *, stdin=None, stdout=None, check: bool = True, quiet: bool = False,
        input_bytes: bytes | None = None) -> subprocess.CompletedProcess:
    result = subprocess.run(args, cwd=REPO_ROOT, stdin=stdin, stdout=stdout if stdout is not None else subprocess.PIPE,
                            stderr=subprocess.PIPE, input=input_bytes)
    if check and result.returncode != 0:
        detail = (result.stderr or b"").decode("utf-8", "replace").strip().splitlines()[-5:]
        raise Fout(f"Commando mislukt ({shlex.join(args[:4])} …): " + " | ".join(detail))
    if not quiet and result.stderr and result.returncode == 0 and os.environ.get("GOVCHAT_BACKUP_VERBOSE"):
        sys.stderr.write(result.stderr.decode("utf-8", "replace"))
    return result


def compose(*args: str, **kwargs) -> subprocess.CompletedProcess:
    return run([*compose_cmd(), *args], **kwargs)


class Stack:
    """Wat `docker compose config` over de diensten, mounts en volumes zegt."""

    def __init__(self) -> None:
        result = compose("config", "--format", "json")
        self.config = json.loads(result.stdout)
        self.project = self.config.get("name") or "govchat"
        self.services: dict = self.config.get("services") or {}
        self.volumes: dict = self.config.get("volumes") or {}

    def has(self, service: str) -> bool:
        return service in self.services

    def running(self) -> set[str]:
        out = compose("ps", "--status", "running", "--services").stdout.decode().split()
        return set(out)

    def image(self, service: str) -> str:
        return (self.services.get(service) or {}).get("image") or ""

    def helper_image(self) -> str:
        for service in ("n8n-postgres", "litellm-postgres", "mongodb"):
            if self.image(service):
                return self.image(service)
        raise Fout("Geen hulpimage gevonden: de Compose-configuratie heeft geen n8n-postgres of mongodb")

    def mount(self, service: str, target: str) -> tuple[str, str] | None:
        """(docker-bron, soort) van de mount op `target`, of None."""
        for item in (self.services.get(service) or {}).get("volumes") or []:
            if item.get("target") != target:
                continue
            if item.get("type") == "bind":
                return item["source"], "bind"
            if item.get("type") == "volume" and item.get("source"):
                key = item["source"]
                name = (self.volumes.get(key) or {}).get("name") or f"{self.project}_{key}"
                return name, f"volume:{key}"
        return None


def volume_exists(name: str) -> bool:
    return run(["docker", "volume", "inspect", name], check=False).returncode == 0


def ensure_source(stack: Stack, source: str, kind: str) -> None:
    if kind.startswith("volume:") and not volume_exists(source):
        key = kind.split(":", 1)[1]
        run(["docker", "volume", "create", "--label", f"com.docker.compose.project={stack.project}",
             "--label", f"com.docker.compose.volume={key}", source])


def source_exists(source: str, kind: str) -> bool:
    return volume_exists(source) if kind.startswith("volume:") else os.path.isdir(source)


def helper(stack: Stack, source: str, mount_mode: str, *command: str, stdin=None, stdout=None,
           input_bytes: bytes | None = None) -> subprocess.CompletedProcess:
    return run(["docker", "run", "--rm", "-i", "--network", "none", "--user", "0:0", "--entrypoint", "sh",
                "-v", f"{source}:/doel:{mount_mode}", stack.helper_image(), "-c", *command],
               stdin=stdin, stdout=stdout, input_bytes=input_bytes)


# Commando's binnen de databasecontainers. Ze lezen gebruiker en wachtwoord uit
# de omgeving van de container zelf, zodat er geen geheim over de opdrachtregel gaat.
MONGO_AUTH = ('set -- ; if [ -n "$MONGO_INITDB_ROOT_USERNAME" ]; then set -- --username "$MONGO_INITDB_ROOT_USERNAME" '
              '--password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin; fi; ')
MONGO_DUMP = MONGO_AUTH + 'exec mongodump --quiet --archive --gzip "$@"'
MONGO_DROP = MONGO_AUTH + ("mongosh --quiet \"$@\" --eval 'db.adminCommand({listDatabases:1}).databases"
                           ".map(d => d.name).filter(n => ![\"admin\",\"config\",\"local\"].includes(n))"
                           ".forEach(n => db.getSiblingDB(n).dropDatabase())'")
MONGO_RESTORE = MONGO_AUTH + ("exec mongorestore --quiet --archive --gzip --drop "
                              "--nsExclude='admin.*' --nsExclude='config.*' --nsExclude='local.*' \"$@\"")
PG_USER = 'U="${POSTGRES_USER:-postgres}"; D="${POSTGRES_DB:-$U}"; '
PG_DUMP = PG_USER + 'exec pg_dump -U "$U" -d "$D" --format=custom'
PG_RESET = PG_USER + ('psql -v ON_ERROR_STOP=1 -q -U "$U" -d postgres '
                      '-c "DROP DATABASE IF EXISTS \\"$D\\" WITH (FORCE)" -c "CREATE DATABASE \\"$D\\" OWNER \\"$U\\""')
PG_RESTORE = PG_USER + 'exec pg_restore --exit-on-error -U "$U" -d "$D"'


def db_exec(service: str, script: str, *, stdin=None, stdout=None) -> subprocess.CompletedProcess:
    return compose("exec", "-T", service, "sh", "-c", script, stdin=stdin, stdout=stdout)


# --------------------------------------------------------------------------- #
# Archief
# --------------------------------------------------------------------------- #

def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def private_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink():
        raise Fout(f"Weigering: {path} is een koppeling")
    os.chmod(path, 0o700)
    return path


@contextlib.contextmanager
def lock(directory: Path):
    handle = (directory / ".backup.lock").open("w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError as error:
        raise Fout("Er loopt al een back-up of herstel in deze map") from error
    try:
        yield
    finally:
        fcntl.flock(handle, fcntl.LOCK_UN)
        handle.close()


def archives(directory: Path) -> list[Path]:
    return sorted(p for p in directory.glob(f"{PREFIX}*.tar*") if re.fullmatch(rf"{PREFIX}\d{{8}}-\d{{6}}\.tar(\.gpg)?", p.name))


def prune(directory: Path, keep: int) -> list[Path]:
    """Ruimt de oudste back-ups op tot er `keep` over zijn; 0 ruimt nooit op."""
    if keep <= 0:
        return []
    found = archives(directory)
    removed = found[:-keep] if len(found) > keep else []
    for path in removed:
        path.unlink()
    return removed


def write_archive(work: Path, target: Path, recipient: str) -> None:
    tmp = target.with_name(f".{target.name}.deels")
    try:
        if recipient:
            with tmp.open("wb") as out:
                gpg = subprocess.Popen(["gpg", "--batch", "--yes", "--trust-model", "always", "--encrypt",
                                        "--recipient", recipient], stdin=subprocess.PIPE, stdout=out, stderr=subprocess.PIPE)
                with tarfile.open(fileobj=gpg.stdin, mode="w|") as tar:
                    for item in sorted(work.iterdir()):
                        tar.add(item, arcname=item.name)
                gpg.stdin.close()
                errors = gpg.stderr.read().decode("utf-8", "replace").strip()
                gpg.stderr.close()
                if gpg.wait() != 0:
                    raise Fout("Versleutelen met gpg is mislukt: " + errors)
        else:
            with tarfile.open(tmp, "w") as tar:
                for item in sorted(work.iterdir()):
                    tar.add(item, arcname=item.name)
        os.chmod(tmp, 0o600)
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)


def unpack(archive: Path, work: Path) -> dict:
    if archive.is_dir():
        source_dir = archive
    else:
        if archive.name.endswith(".gpg"):
            plain = work / "archief.tar"
            with plain.open("wb") as out:
                result = subprocess.run(["gpg", "--batch", "--decrypt", str(archive)], stdout=out, stderr=subprocess.PIPE)
            if result.returncode != 0:
                raise Fout("Ontsleutelen met gpg is mislukt; staat de geheime sleutel op deze machine? "
                           + result.stderr.decode("utf-8", "replace").strip()[-300:])
            archive = plain
        source_dir = work / "inhoud"
        source_dir.mkdir(mode=0o700)
        with tarfile.open(archive, "r:*") as tar:
            for member in tar.getmembers():
                if not member.isfile() or "/" in member.name or member.name.startswith("."):
                    raise Fout(f"Onverwacht onderdeel in de back-up: {member.name!r}")
            tar.extractall(source_dir, filter="data")
        if archive.name == "archief.tar":
            archive.unlink()
    manifest = verify(source_dir)
    manifest["_map"] = str(source_dir)
    return manifest


def verify(directory: Path) -> dict:
    manifest_path = directory / "manifest.json"
    if not manifest_path.is_file():
        raise Fout("Dit is geen GovChat-back-up: manifest.json ontbreekt")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("formaat") != FORMAT:
        raise Fout(f"Onbekend back-upformaat {manifest.get('formaat')!r}; dit script kent formaat {FORMAT}")
    for part in manifest.get("onderdelen", []):
        path = directory / part["bestand"]
        if not path.is_file():
            raise Fout(f"Onderdeel {part['naam']} ontbreekt in de back-up")
        if sha256(path) != part["sha256"]:
            raise Fout(f"Onderdeel {part['naam']} is beschadigd: de controlesom klopt niet")
    return manifest


# --------------------------------------------------------------------------- #
# Back-up maken
# --------------------------------------------------------------------------- #

def say(message: str) -> None:
    print(message, flush=True)


def make_backup(args: argparse.Namespace) -> int:
    conf = settings()
    directory = private_dir(Path(args.doel).expanduser() if args.doel else conf["dir"])
    stack = Stack()
    running = stack.running()
    stamp = dt.datetime.now(dt.timezone.utc)
    name = f"{PREFIX}{stamp.strftime('%Y%m%d-%H%M%S')}.tar" + (".gpg" if conf["recipient"] else "")
    target = directory / name
    if target.exists():
        raise Fout(f"{target} bestaat al; wacht een seconde en probeer opnieuw")

    with lock(directory), tempfile.TemporaryDirectory(prefix=".maken-", dir=directory) as tmp:
        work = Path(tmp)
        parts: list[dict] = []
        skipped: list[str] = []

        for db in DATABASES:
            if not stack.has(db.service):
                continue
            if db.service not in running:
                raise Fout(f"De database {db.service} staat in de configuratie maar draait niet. "
                           "Start de stack (make up) en probeer opnieuw.")
            file = work / f"{db.name}.{'archive.gz' if db.kind == 'mongo' else 'pgdump'}"
            say(f"Database {db.name}: {db.description}")
            with file.open("wb") as out:
                db_exec(db.service, MONGO_DUMP if db.kind == "mongo" else PG_DUMP, stdout=out)
            parts.append({"naam": db.name, "soort": db.kind, "dienst": db.service, "bestand": file.name})

        for item in FILES:
            if not stack.has(item.service):
                continue
            found = stack.mount(item.service, item.target)
            if not found:
                skipped.append(f"{item.name} (geen mount op {item.target})")
                continue
            source, kind = found
            if not source_exists(source, kind):
                skipped.append(f"{item.name} (nog niet aangemaakt)")
                continue
            file = work / f"{item.name}.tar.gz"
            say(f"Bestanden {item.name}: {item.description}")
            stopped = item.stop and item.service in running
            if stopped:
                compose("stop", item.service)
            try:
                with file.open("wb") as out:
                    helper(stack, source, "ro", "tar -czf - -C /doel .", stdout=out)
            finally:
                if stopped:
                    compose("start", item.service)
            parts.append({"naam": item.name, "soort": "bestanden", "dienst": item.service, "pad": item.target,
                          "bestand": file.name})

        present = [n for n in SETTINGS_FILES if (REPO_ROOT / n).is_file()]
        if present:
            file = work / "serverinstellingen.tar"
            with tarfile.open(file, "w") as tar:
                for n in present:
                    tar.add(REPO_ROOT / n, arcname=n)
            parts.append({"naam": "serverinstellingen", "soort": "instellingen", "bestand": file.name, "bestanden": present})

        for part in parts:
            path = work / part["bestand"]
            part["bytes"] = path.stat().st_size
            part["sha256"] = sha256(path)
        manifest = {
            "formaat": FORMAT,
            "govchat_versie": version(),
            "gemaakt": stamp.isoformat(timespec="seconds"),
            "compose_project": stack.project,
            "onderdelen": parts,
            "overgeslagen": skipped,
        }
        (work / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        say("Archief schrijven" + (" (versleuteld met gpg)" if conf["recipient"] else ""))
        write_archive(work, target, conf["recipient"])

    removed = prune(directory, conf["keep"])
    size = target.stat().st_size
    write_status(stack, {"laatste": manifest["gemaakt"], "versie": manifest["govchat_versie"], "bestand": target.name,
                         "bytes": size, "versleuteld": bool(conf["recipient"]), "onderdelen": len(parts)})
    say(f"\nBack-up klaar: {target} ({size / 1_048_576:.1f} MB, {len(parts)} onderdelen, versie {manifest['govchat_versie']})")
    for item in skipped:
        say(f"  overgeslagen: {item}")
    for path in removed:
        say(f"  opgeruimd: {path.name}")
    if not conf["recipient"]:
        say("Let op: deze back-up is niet versleuteld. Zet GOVCHAT_BACKUP_GPG_RECIPIENT of versleutel hem "
            "voordat hij de server verlaat (zie docs/back-up-en-herstel.md).")
    return 0


def write_status(stack: Stack, status: dict) -> None:
    """Laat het beheerpaneel de laatste back-up tonen. Mislukt dit, dan blijft de back-up geldig."""
    found = stack.mount("govchat-overlay-admin", "/data") if stack.has("govchat-overlay-admin") else None
    if not found:
        return
    source, kind = found
    if not source_exists(source, kind):
        return
    body = (json.dumps(status, ensure_ascii=False) + "\n").encode()
    try:
        helper(stack, source, "rw", f'cat > /doel/.{STATUS_FILE}.tmp && chown "$(stat -c %u:%g /doel)" /doel/.{STATUS_FILE}.tmp '
               f'&& chmod 644 /doel/.{STATUS_FILE}.tmp && mv /doel/.{STATUS_FILE}.tmp /doel/{STATUS_FILE}', input_bytes=body)
    except Fout as error:
        say(f"Let op: de status voor het beheerpaneel kon niet worden geschreven ({error})")


# --------------------------------------------------------------------------- #
# Herstellen
# --------------------------------------------------------------------------- #

def restore_settings(source_dir: Path, part: dict, *, overwrite: bool) -> list[str]:
    notes = []
    with tarfile.open(source_dir / part["bestand"]) as tar:
        for member in tar.getmembers():
            if member.name not in SETTINGS_FILES or not member.isfile():
                raise Fout(f"Onverwacht bestand in de serverinstellingen: {member.name!r}")
            content = tar.extractfile(member).read()
            target = REPO_ROOT / member.name
            if target.exists() and target.read_bytes() == content:
                continue
            if target.exists() and not overwrite:
                aside = target.with_name(f"{member.name}.uit-backup")
                aside.write_bytes(content)
                os.chmod(aside, 0o600)
                notes.append(f"{member.name} wijkt af van de back-up; de versie uit de back-up staat in {aside.name}. "
                             "Geheimen zoals N8N_ENCRYPTION_KEY en CREDS_KEY moeten gelijk zijn aan de oude server.")
                continue
            target.write_bytes(content)
            os.chmod(target, 0o600)
            notes.append(f"{member.name} teruggezet uit de back-up")
    return notes


def confirm(manifest: dict, project: str) -> bool:
    say(f"\nDit zet de back-up van {manifest['gemaakt']} (versie {manifest['govchat_versie']}) terug in project {project}.")
    say("Alle huidige gesprekken, workflows, instellingen en bestanden van deze installatie worden vervangen.")
    if not sys.stdin.isatty():
        say("Geen terminal om te bevestigen; gebruik --ja (make restore ... JA=1).")
        return False
    return input("Typ HERSTEL om door te gaan: ").strip() == "HERSTEL"


def restore(args: argparse.Namespace) -> int:
    archive = Path(args.bestand).expanduser().resolve()
    if not archive.exists():
        raise Fout(f"{archive} bestaat niet")
    conf = settings()
    work_parent = private_dir(Path(args.werkmap).expanduser() if args.werkmap else conf["dir"])
    with lock(work_parent), tempfile.TemporaryDirectory(prefix=".herstel-", dir=work_parent) as tmp:
        say("Back-up uitpakken en controlesommen nagaan")
        manifest = unpack(archive, Path(tmp))
        source_dir = Path(manifest["_map"])
        current = version()
        if manifest["govchat_versie"] != current and not args.andere_versie:
            raise Fout(f"De back-up is van versie {manifest['govchat_versie']}, deze checkout is {current}. "
                       f"Zet eerst dezelfde versie neer (git checkout v{manifest['govchat_versie']}), herstel, en werk daarna bij "
                       "volgens docs/bijwerken.md. Weet je wat je doet, gebruik dan --andere-versie.")
        parts = {p["naam"]: p for p in manifest["onderdelen"]}

        notes = []
        if "serverinstellingen" in parts:
            notes = restore_settings(source_dir, parts["serverinstellingen"], overwrite=args.instellingen_overschrijven)

        stack = Stack()
        plan: list[tuple[dict, object, tuple[str, str] | None]] = []
        missing = []
        for item in FILES:
            if item.name in parts:
                found = stack.mount(item.service, item.target) if stack.has(item.service) else None
                if not found:
                    missing.append(f"{item.name} (dienst {item.service})")
                plan.append((parts[item.name], item, found))
        for db in DATABASES:
            if db.name in parts and not stack.has(db.service):
                missing.append(f"{db.name} (dienst {db.service})")
        if missing:
            raise Fout("Deze onderdelen van de back-up hebben geen plek in de huidige configuratie: "
                       + ", ".join(missing) + ". Zet dezelfde COMPOSE_FILE en COMPOSE_PROFILES als op de oude server.")

        if not args.ja and not confirm(manifest, stack.project):
            say("Afgebroken; er is niets gewijzigd.")
            return 1

        say("Stack stoppen")
        compose("down", "--remove-orphans")

        for part, item, (source, kind) in plan:
            say(f"Bestanden {item.name} terugzetten")
            ensure_source(stack, source, kind)
            with (source_dir / part["bestand"]).open("rb") as handle:
                helper(stack, source, "rw", "find /doel -mindepth 1 -maxdepth 1 -exec rm -rf {} + && tar -xzpf - -C /doel",
                       stdin=handle)
        for item in CACHES:
            found = stack.mount(item.service, item.target) if stack.has(item.service) else None
            if found and source_exists(*found):
                say(f"{item.description[0].upper()}{item.description[1:]} leegmaken; die bouwt zichzelf opnieuw op")
                helper(stack, found[0], "rw", "find /doel -mindepth 1 -maxdepth 1 -exec rm -rf {} +")

        dbs = [db for db in DATABASES if db.name in parts]
        if dbs:
            say("Databases starten")
            compose("up", "-d", "--wait", *[db.service for db in dbs])
        for db in dbs:
            say(f"Database {db.name} terugzetten")
            with (source_dir / parts[db.name]["bestand"]).open("rb") as handle:
                if db.kind == "mongo":
                    db_exec(db.service, MONGO_DROP)
                    db_exec(db.service, MONGO_RESTORE, stdin=handle)
                else:
                    db_exec(db.service, PG_RESET)
                    db_exec(db.service, PG_RESTORE, stdin=handle)

    if args.niet_starten:
        say("\nHerstel klaar. De stack is niet gestart; start hem met make up.")
    else:
        say("Stack starten")
        compose("up", "-d")
        say("\nHerstel klaar en de stack is gestart.")
    for note in notes:
        say(f"  {note}")
    if manifest["govchat_versie"] != current:
        say(f"  De back-up is van versie {manifest['govchat_versie']}; draai make migraties voor versie {current}.")
    for item in manifest.get("overgeslagen", []):
        say(f"  zat niet in de back-up: {item}")
    return 0


def check(args: argparse.Namespace) -> int:
    archive = Path(args.bestand).expanduser().resolve()
    with tempfile.TemporaryDirectory(prefix="govchat-controle-") as tmp:
        manifest = unpack(archive, Path(tmp))
    say(f"Back-up in orde: gemaakt {manifest['gemaakt']}, versie {manifest['govchat_versie']}")
    for part in manifest["onderdelen"]:
        say(f"  {part['naam']:<26} {part['bytes'] / 1_048_576:8.1f} MB")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Back-up en herstel van GovChat-NL (zie docs/back-up-en-herstel.md)")
    sub = parser.add_subparsers(dest="opdracht", required=True)
    p = sub.add_parser("maken", help="Maak een back-up van de draaiende stack")
    p.add_argument("--doel", help="Map voor de back-up (standaard GOVCHAT_BACKUP_DIR)")
    p.set_defaults(func=make_backup)
    p = sub.add_parser("terugzetten", help="Zet een back-up terug")
    p.add_argument("bestand")
    p.add_argument("--ja", action="store_true", help="Niet om bevestiging vragen")
    p.add_argument("--niet-starten", action="store_true", help="De stack na het herstel niet starten")
    p.add_argument("--andere-versie", action="store_true", help="Ook terugzetten als de versie van de checkout afwijkt")
    p.add_argument("--instellingen-overschrijven", action="store_true", help=".env en docker-compose.local.yml overschrijven")
    p.add_argument("--werkmap", help="Map voor het tijdelijk uitpakken (standaard GOVCHAT_BACKUP_DIR)")
    p.set_defaults(func=restore)
    p = sub.add_parser("controleren", help="Controleer een back-up zonder iets te wijzigen")
    p.add_argument("bestand")
    p.set_defaults(func=check)
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except Fout as error:
        print(f"Fout: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

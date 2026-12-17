#!/usr/bin/env python3
"""Read-only check that a server starts the stack with one fixed list of Compose files.

Checks, without changing anything:
- which Compose files apply (COMPOSE_FILE from the environment or .env);
- that the server-specific overlay docker-compose.local.yml is in that list
  when it exists, and that every listed file exists;
- that no tracked file has local changes (server settings belong in .env and
  docker-compose.local.yml, not in tracked files);
- that running containers were started with the same files.

Prints only file names and service names, never values from .env.
Exit code 0 when everything matches, 1 otherwise.
"""

import json
import os
import pathlib
import subprocess
import sys

LOCAL_OVERLAY = "docker-compose.local.yml"
DEFAULT_FILES = ["docker-compose.yml", "docker-compose.override.yml"]


def read_env_value(env_file, name):
    try:
        lines = pathlib.Path(env_file).read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return None
    value = None
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("#") or "=" not in stripped:
            continue
        key, raw = stripped.split("=", 1)
        if key.strip() == name:
            value = raw.strip().strip("'\"")
    return value


def compose_files(root, environ=None):
    environ = os.environ if environ is None else environ
    value = environ.get("COMPOSE_FILE") or read_env_value(root / ".env", "COMPOSE_FILE")
    if not value:
        return [name for name in DEFAULT_FILES if (root / name).exists()], False
    separator = environ.get("COMPOSE_PATH_SEPARATOR") or read_env_value(root / ".env", "COMPOSE_PATH_SEPARATOR") or os.pathsep
    return [part for part in value.split(separator) if part], True


def tracked_changes(root, run=subprocess.run):
    result = run(["git", "-C", str(root), "status", "--porcelain=v1", "--untracked-files=no"],
                 check=True, capture_output=True, text=True)
    return [line[3:] for line in result.stdout.splitlines() if line.strip()]


def running_config_files(project, run=subprocess.run):
    ids = run(["docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={project}"],
              check=True, capture_output=True, text=True).stdout.split()
    if not ids:
        return {}
    containers = json.loads(run(["docker", "inspect", *ids], check=True, capture_output=True, text=True).stdout)
    files = {}
    for container in containers:
        labels = (container.get("Config") or {}).get("Labels") or {}
        service = labels.get("com.docker.compose.service", "?")
        config = labels.get("com.docker.compose.project.config_files", "")
        files[service] = [pathlib.Path(p).name for p in config.split(",") if p]
    return files


def check(root, environ=None, run=subprocess.run, project=None):
    problems = []
    files, explicit = compose_files(root, environ)
    print("Compose-bestanden: " + (", ".join(files) or "(geen)") + ("" if explicit else " (standaard, COMPOSE_FILE niet gezet)"))
    for name in files:
        if not (root / name).exists():
            problems.append(f"{name} staat in COMPOSE_FILE maar bestaat niet")
    if (root / LOCAL_OVERLAY).exists():
        if not explicit:
            problems.append(f"{LOCAL_OVERLAY} bestaat, maar COMPOSE_FILE is niet gezet; Compose gebruikt het bestand dan niet")
        elif files[-1:] != [LOCAL_OVERLAY]:
            problems.append(f"{LOCAL_OVERLAY} moet als laatste in COMPOSE_FILE staan")
    try:
        changed = tracked_changes(root, run)
    except (OSError, subprocess.CalledProcessError):
        changed = []
        problems.append("git status kon niet worden gelezen")
    for path in changed:
        problems.append(f"lokale wijziging in gevolgd bestand: {path}")
    project = project or (environ or os.environ).get("COMPOSE_PROJECT_NAME") or read_env_value(root / ".env", "COMPOSE_PROJECT_NAME") or root.name
    try:
        running = running_config_files(project, run)
    except (OSError, subprocess.CalledProcessError, ValueError):
        running = {}
        print("Draaiende containers: niet te lezen (geen Docker-toegang)")
    expected = [pathlib.Path(name).name for name in files]
    for service, used in sorted(running.items()):
        if used and used != expected:
            problems.append(f"container {service} draait met andere bestanden: {', '.join(used)}")
    for problem in problems:
        print("NIET OK: " + problem)
    if not problems:
        print("OK: één vaste bestandenlijst, geen lokale wijzigingen in gevolgde bestanden")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(check(pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()))

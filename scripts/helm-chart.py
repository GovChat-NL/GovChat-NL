#!/usr/bin/env python3
"""Leidt de Kubernetes-onderdelen van de Helm-chart af uit docker-compose.yml.

De chart in charts/govchat-nl gebruikt dezelfde omgevingsvariabelen als Docker
Compose. Dit script leest docker-compose.yml en schrijft:

- charts/govchat-nl/templates/_gegenereerd.tpl: per onderdeel de omgevings-
  variabelen, de mounts, het commando en het standaardimage, met dezelfde
  standaardwaarden als in Compose;
- charts/govchat-nl/bestanden.Dockerfile: het image met de bestanden uit deze
  repository die Compose als bind mount in de containers legt (scripts, overlay,
  workflows, configuratie).

Gebruik:
  python3 scripts/helm-chart.py           # opnieuw genereren
  python3 scripts/helm-chart.py --check   # alleen controleren (CI)

Wijzig de gegenereerde bestanden nooit met de hand. Zie docs/kubernetes.md.
"""

import argparse
import pathlib
import re
import shlex
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
CHART = ROOT / "charts" / "govchat-nl"
TEMPLATE = CHART / "templates" / "_gegenereerd.tpl"
DOCKERFILE = CHART / "bestanden.Dockerfile"
ENV_EXAMPLE = ROOT / ".env.example"

# Onderdeel in de chart -> service in docker-compose.yml.
COMPONENTS = {
    "librechat": "librechat",
    "retention": "govchat-retention",
    "proxy": "librechat-proxy",
    "mongodb": "mongodb",
    "redis": "redis",
    "meilisearch": "meilisearch",
    "litellmPostgres": "litellm-postgres",
    "litellm": "litellm",
    "n8nPostgres": "n8n-postgres",
    "n8n": "n8n",
    "n8nRunners": "n8n-runners",
    "n8nBootstrap": "n8n-bootstrap",
    "n8nLogPruner": "n8n-log-pruner",
    "bridge": "n8n-openai-bridge",
    "admin": "govchat-overlay-admin",
}

# Images die GovChat-NL zelf bouwt. De chart haalt ze uit de registry van het
# project (zie docs/images-uit-ci.md) of uit een eigen opgegeven image.
OWN_IMAGES = {
    "admin": "admin",
    "n8nLogPruner": "n8n-log-pruner",
    "bridge": None,  # staat in een eigen repository; zie docs/kubernetes.md
}

# Waar Compose zijn gegevens bewaart. Onder GOVCHAT_DATA_ROOT staan de
# gedeelde mappen (één gedeeld volume in Kubernetes), behalve de databases,
# die elk een eigen volume krijgen.
DATA_ROOT = "${GOVCHAT_DATA_ROOT:-/opt/librechat}/"
OWN_DATA = {"data/mongodb", "data/redis", "data/meilisearch", "data/litellm-postgres"}
NAMED_VOLUMES = {"n8n-data": ("gedeeld", "n8n-data"), "n8n-postgres-data": ("data", None)}

# Geheimen komen uit een Kubernetes Secret met dezelfde sleutelnamen als in .env.
# GOVCHAT_INSIGHTS_MONGO_URI bevat het wachtwoord van het leesaccount voor Inzicht.
SECRET_NAME = re.compile(r"(^|_)(SECRET|PASSWORD|PASS|KEY|TOKEN|IV|USER|USERNAME)$|CREDENTIAL|^CREDS_|^GOVCHAT_INSIGHTS_MONGO_URI$")
# Zonder deze sleutels start de kern niet; Kubernetes start de pod dan niet en
# meldt welke sleutel ontbreekt.
REQUIRED_SECRETS = {
    "MONGO_ROOT_USER", "MONGO_ROOT_PASS", "JWT_SECRET", "JWT_REFRESH_SECRET", "CREDS_KEY", "CREDS_IV",
    "MEILI_MASTER_KEY", "LITELLM_MASTER_KEY", "LITELLM_SALT_KEY", "LITELLM_API_KEY",
    "LITELLM_POSTGRES_PASSWORD", "N8N_POSTGRES_PASSWORD", "N8N_ENCRYPTION_KEY", "N8N_RUNNERS_AUTH_TOKEN",
    "N8N_WEBHOOK_TOKEN", "N8N_OPENAI_BRIDGE_BEARER_TOKEN",
}

HEADER = """{{- /*
GEGENEREERD door scripts/helm-chart.py uit docker-compose.yml. Niet met de hand wijzigen:
pas docker-compose.yml aan en draai `python3 scripts/helm-chart.py`.
*/ -}}
"""


# Namen die op een geheim lijken maar het niet zijn.
NOT_SECRET = re.compile(r"_SOURCE_KEY$")


def is_secret(name):
    return bool(SECRET_NAME.search(name)) and not NOT_SECRET.search(name)


# ---------------------------------------------------------------- interpolatie
class Var:
    def __init__(self, name, op, default):
        self.name, self.op, self.default = name, op, default  # default: lijst van delen of None

    def __repr__(self):
        return f"Var({self.name!r}, {self.op!r}, {self.default!r})"


def parse(text):
    """Compose-interpolatie naar een lijst van tekst en Var's."""
    parts, i, buf = [], 0, ""
    while i < len(text):
        if text.startswith("$$", i):
            buf += "$"
            i += 2
            continue
        if text.startswith("${", i):
            if buf:
                parts.append(buf)
                buf = ""
            var, i = parse_var(text, i + 2)
            parts.append(var)
            continue
        if text[i] == "$" and re.match(r"[A-Za-z_]", text[i + 1:i + 2] or ""):
            raise ValueError(f"onverwachte $NAAM zonder accolades in {text!r}")
        buf += text[i]
        i += 1
    if buf:
        parts.append(buf)
    return parts


def parse_var(text, i):
    match = re.match(r"[A-Za-z_][A-Za-z0-9_]*", text[i:])
    if not match:
        raise ValueError(f"ongeldige variabele in {text!r}")
    name = match.group(0)
    i += len(name)
    if text[i] == "}":
        return Var(name, None, None), i + 1
    for op in (":-", "-", ":?", "?"):
        if text.startswith(op, i):
            i += len(op)
            break
    else:
        raise ValueError(f"onbekende operator in {text!r}")
    depth, start = 0, i
    while True:
        if text.startswith("${", i):
            depth += 1
            i += 2
            continue
        if text[i] == "}":
            if depth == 0:
                break
            depth -= 1
        i += 1
    return Var(name, op, parse(text[start:i])), i + 1


def secret_vars(parts):
    found = []
    for part in parts:
        if isinstance(part, Var):
            if is_secret(part.name):
                found.append(part.name)
            if part.default:
                found.extend(secret_vars(part.default))
    return found


def gostr(text):
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def expr(parts, fallbacks):
    """Go-template-expressie voor een waarde zonder geheimen (of met $(…)-verwijzingen)."""
    pieces = []
    for part in parts:
        if isinstance(part, str):
            pieces.append(gostr(part))
        elif is_secret(part.name):
            pieces.append(gostr(f"$({fallbacks[part.name]})"))
        else:
            if part.op in (":?", "?"):
                raise ValueError(f"verplichte variabele {part.name} wordt niet ondersteund")
            default = expr(part.default or [], fallbacks)
            pieces.append(
                f'(include "govchat.var" (dict "root" $ "name" {gostr(part.name)} '
                f'"op" {gostr(part.op or ":-")} "default" {default}))'
            )
    if not pieces:
        return '""'
    if len(pieces) == 1:
        return pieces[0]
    return "(print " + " ".join(pieces) + ")"


def env_example_defaults():
    values = {}
    for line in ENV_EXAMPLE.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z0-9_]+)=(.*)$", line)
        if not match:
            continue
        value = match.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[match.group(1)] = value
    return values


def with_example_default(parts, example):
    """Een ${X} zonder standaardwaarde krijgt de waarde uit .env.example (alleen niet-geheimen)."""
    out = []
    for part in parts:
        if isinstance(part, Var) and part.op is None and not is_secret(part.name) and example.get(part.name):
            part = Var(part.name, ":-", [example[part.name]])
        elif isinstance(part, Var) and part.default:
            part = Var(part.name, part.op, with_example_default(part.default, example))
        out.append(part)
    return out


def secret_ref(key, indent):
    pad = " " * indent
    return (
        f"{pad}valueFrom:\n{pad}  secretKeyRef:\n"
        f'{pad}    name: {{{{ include "govchat.secretName" $ }}}}\n'
        f"{pad}    key: {key}\n{pad}    optional: {'false' if key in REQUIRED_SECRETS else 'true'}\n"
    )


def env_block(environment, example):
    if isinstance(environment, list):
        environment = dict(item.split("=", 1) for item in environment)
    helpers, entries = {}, []

    def helper(name):
        if name not in helpers:
            helpers[name] = f"GOVCHAT_GEHEIM_{name}"
        return helpers[name]

    for key, raw in (environment or {}).items():
        value = "" if raw is None else str(raw)
        parts = with_example_default(parse(value), example)
        secrets = secret_vars(parts)
        if not secrets:
            entries.append(f"- name: {key}\n  value: {{{{ {expr(parts, {})} | quote }}}}\n")
            continue
        single = len(parts) == 1 and isinstance(parts[0], Var) and is_secret(parts[0].name)
        if single:
            var = parts[0]
            default = var.default or []
            if not default or default == [""]:
                entries.append(f"- name: {key}\n{secret_ref(var.name, 2)}")
                continue
            # ${A:-${B}}: A uit het Secret als de beheerder die sleutel heeft opgegeven, anders B.
            if len(default) == 1 and isinstance(default[0], Var) and is_secret(default[0].name):
                inner = default[0]
                entries.append(
                    f'{{{{- if has {gostr(var.name)} ($.Values.secret.optionalKeys | default list) }}}}\n'
                    f"- name: {key}\n{secret_ref(var.name, 2)}"
                    f"{{{{- else }}}}\n- name: {key}\n{secret_ref(inner.name, 2)}{{{{- end }}}}\n"
                )
                continue
            raise ValueError(f"{key}: geheim met een vaste standaardwaarde wordt niet ondersteund")
        # Samengestelde waarde met geheimen, zoals MONGO_URI: verwijs met $(…) naar hulpvariabelen.
        optional = sorted(set(secrets) - REQUIRED_SECRETS)
        if optional:
            # $(NAAM) blijft letterlijk staan als een optionele sleutel ontbreekt.
            raise ValueError(f"{key}: samengestelde waarde met optionele geheimen {optional}")
        fallbacks = {name: helper(name) for name in secrets}
        entries.append(f"- name: {key}\n  value: {{{{ {expr(parts, fallbacks)} | quote }}}}\n")
    head = "".join(f"- name: {alias}\n{secret_ref(name, 2)}" for name, alias in sorted(helpers.items()))
    return head + "".join(entries)


# ---------------------------------------------------------------------- mounts
def split_volume(spec):
    """Splitst bron:doel:opties op dubbele punten buiten ${...}."""
    pieces, depth, buf = [], 0, ""
    for index, char in enumerate(spec):
        if spec.startswith("${", index):
            depth += 1
        elif char == "}" and depth:
            depth -= 1
        if char == ":" and depth == 0:
            pieces.append(buf)
            buf = ""
            continue
        buf += char
    pieces.append(buf)
    return pieces


def mounts_block(service):
    mounts, bundled, tmp = [], set(), []
    for spec in service.get("volumes", []) or []:
        pieces = split_volume(spec)
        read_only = len(pieces) > 2 and "ro" in pieces[2].split(",")
        source, target = pieces[0], pieces[1]
        if source.startswith(DATA_ROOT):
            sub = source[len(DATA_ROOT):]
            if sub in OWN_DATA:
                mounts.append(("data", target, None, read_only))
            else:
                mounts.append(("gedeeld", target, sub, read_only))
            continue
        if source in NAMED_VOLUMES:
            volume, sub = NAMED_VOLUMES[source]
            mounts.append((volume, target, sub, read_only))
            continue
        match = re.fullmatch(r"\$\{[A-Z0-9_]+:-(\./[^}]+)\}", source)
        if match:
            source = match.group(1)
        if source.startswith("./"):
            path = source[2:].rstrip("/")
            bundled.add(path)
            mounts.append(("bestanden", target, path, True))
            continue
        raise ValueError(f"onbekende volumebron {source!r}")
    for index, path in enumerate(service.get("tmpfs", []) or []):
        name = f"tmp-{index}"
        tmp.append(name)
        mounts.append((name, path, None, False))
    text = ""
    for volume, target, sub, read_only in mounts:
        text += f"- name: {volume}\n  mountPath: {target}\n"
        if sub:
            text += f"  subPath: {sub}\n"
        if read_only:
            text += "  readOnly: true\n"
    return text, bundled, tmp


def command_block(value, example):
    if value is None:
        return ""
    items = shlex.split(value) if isinstance(value, str) else [str(item) for item in value]
    out = ""
    for item in items:
        parts = with_example_default(parse(item), example)
        if secret_vars(parts):
            raise ValueError(f"geheim in een commando: {item!r}")
        out += f"- {{{{ {expr(parts, {})} | quote }}}}\n"
    return out


def image_default(component, service, example):
    if component in OWN_IMAGES:
        return None
    return expr(with_example_default(parse(service["image"]), example), {})


def define(name, body):
    return f'{{{{- define "{name}" -}}}}\n{body}{{{{- end }}}}\n\n'


def all_secret_keys():
    """Alle sleutels die de chart uit het Secret leest."""
    compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    keys = set()
    for name in COMPONENTS.values():
        environment = compose["services"][name].get("environment") or {}
        if isinstance(environment, list):
            environment = dict(item.split("=", 1) for item in environment)
        for value in environment.values():
            keys.update(secret_vars(parse("" if value is None else str(value))))
    return keys


def generate():
    compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    example = env_example_defaults()
    out, bundled_all = [HEADER], set()
    for component, name in COMPONENTS.items():
        service = compose["services"][name]
        mounts, bundled, tmp = mounts_block(service)
        bundled_all |= bundled
        out.append(f"{{{{- /* {component}: service {name} in docker-compose.yml */ -}}}}\n")
        out.append(define(f"govchat.env.{component}", env_block(service.get("environment"), example)))
        out.append(define(f"govchat.mounts.{component}", mounts))
        out.append(define(f"govchat.tmpVolumes.{component}", "".join(f"- name: {t}\n  emptyDir: {{}}\n" for t in tmp)))
        out.append(define(f"govchat.command.{component}", command_block(service.get("entrypoint"), example)))
        out.append(define(f"govchat.args.{component}", command_block(service.get("command"), example)))
        default = image_default(component, service, example)
        if default:
            out.append(define(f"govchat.imageDefault.{component}", f"{{{{ {default} }}}}\n"))
    # Een bestand in een map die al helemaal meegaat, hoeft niet apart.
    paths = sorted(p for p in bundled_all if not any(p.startswith(d + "/") for d in bundled_all))
    out.append(define("govchat.secretKeys", "".join(f"- {gostr(k)}\n" for k in sorted(all_secret_keys()))))
    out.append(define("govchat.requiredSecretKeys", "".join(f"- {gostr(k)}\n" for k in sorted(REQUIRED_SECRETS))))
    out.append(define("govchat.bundledPaths", "".join(f"- {gostr(p)}\n" for p in paths)))
    template = "".join(out).rstrip("\n") + "\n"
    dockerfile = dockerfile_text(paths)
    return template, dockerfile, paths


def dockerfile_text(paths):
    lines = [
        "# GEGENEREERD door scripts/helm-chart.py uit docker-compose.yml. Niet met de hand wijzigen.",
        "#",
        "# De bestanden uit deze repository die Docker Compose als bind mount in de",
        "# containers legt. In Kubernetes kopieert een init-container ze uit dit image",
        "# naar een leeg volume, en mounten de containers ze op dezelfde plek als in Compose.",
        "FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2",
        "",
    ]
    for path in paths:
        target = "/bestanden/" + path + ("/" if (ROOT / path).is_dir() else "")
        lines.append(f"COPY --chmod=a+rX {path} {target}")
    lines += ["", "USER 65534:65534", 'CMD ["ls", "/bestanden"]', ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="alleen controleren of de bestanden kloppen")
    args = parser.parse_args()
    template, dockerfile, paths = generate()
    missing = [p for p in paths if not (ROOT / p).exists()]
    if missing:
        print("Deze bestanden uit docker-compose.yml bestaan niet:", ", ".join(missing), file=sys.stderr)
        return 1
    stale = []
    for path, text in ((TEMPLATE, template), (DOCKERFILE, dockerfile)):
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if current != text:
            stale.append(path.relative_to(ROOT).as_posix())
            if not args.check:
                path.write_text(text, encoding="utf-8")
    if args.check and stale:
        print("De Helm-chart loopt achter op docker-compose.yml: " + ", ".join(stale), file=sys.stderr)
        print("Draai: python3 scripts/helm-chart.py", file=sys.stderr)
        return 1
    print("Helm-chart klopt met docker-compose.yml" if not stale else "Bijgewerkt: " + ", ".join(stale))
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Versie en wijzigingsoverzicht van GovChat-NL bijhouden.

Zie docs/releases.md voor het hele releaseproces. Kort:

  release.py check                 VERSION en CHANGELOG.md hebben de juiste vorm
  release.py check --release       idem, en de versie is klaar om uit te brengen
  release.py changelog [--write]   "Nog niet uitgebracht" opnieuw maken uit de commits
  release.py prepare 27.03.0       VERSION zetten en de sectie omzetten naar die versie
  release.py next-dev 27.06.0      na een release: VERSION wordt 27.06.0-dev
  release.py notes 27.03.0         de releasenotes van een versie, voor de GitHub-release

Het wijzigingsoverzicht komt uit de onderwerpregels van de commits, die de
Conventional Commits volgen (zie AGENTS.md). Het script leest alleen git en
twee bestanden in de repository; het praat niet met GitHub.
"""

import argparse
import datetime
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO_URL = "https://github.com/govchat-nl/govchat-nl"

# Kalenderversie JJ.MM.patch, zoals Ubuntu: jaar en maand waarin de release
# uitkomt (twee cijfers, maand met voorloopnul) en een volgnummer voor patches.
# Op dev met -dev erachter.
VERSION_RE = re.compile(r"^(?P<year>\d{2})\.(?P<month>0[1-9]|1[0-2])\.(?P<patch>0|[1-9]\d*)(?P<dev>-dev)?$")
# Alleen tags in precies deze vorm zijn productreleases. De datasettag
# v2026.10.08 (jaar in vier cijfers) valt erbuiten.
TAG_RE = re.compile(r"^v\d{2}\.(?:0[1-9]|1[0-2])\.(?:0|[1-9]\d*)$")
# De eerste release stond kort online als 2027.1.0 en heet sinds de overstap op
# JJ.MM 26.12.0 (zie CHANGELOG.md). In de geschiedenis van dev staat VERSION
# daar nog met de oude naam; zonder deze vertaling vindt last_release geen
# vorige release en schrijft make changelog "er is nog geen eerdere versie".
RENAMED_RELEASES = {"2027.1.0": "26.12.0"}

UNRELEASED = "## Nog niet uitgebracht"
SUMMARY_PLACEHOLDER = "_Samenvatting in gewone taal: schrijf hier vóór de release in twee of drie zinnen wat deze versie voor gebruikers en beheerders betekent._"
HEADER = f"""# Wijzigingsoverzicht

Wat er per versie van GovChat-NL is veranderd. Versies heten `JJ.MM.patch` (bijvoorbeeld `26.12.0`); zie [docs/releases.md](docs/releases.md) voor het versieschema, het ritme en hoe een release wordt gemaakt.

De lijsten komen uit de onderwerpregels van de commits (Conventional Commits) en worden gemaakt met `make changelog`. Alleen de sectie "Nog niet uitgebracht" wordt door dat commando overschreven; een uitgebrachte versie pas je zo nodig met de hand aan.

"""

SECTIONS = [
    ("breaking", "Let op bij bijwerken"),
    ("feat", "Nieuw"),
    ("fix", "Opgelost"),
    ("perf", "Sneller"),
    ("docs", "Documentatie"),
    ("other", "Overig"),
]
# Interne wijzigingen tellen we wel, maar noemen we niet los.
INTERNAL = {"chore", "test", "ci", "build", "refactor", "style", "release", "revert"}
COMMIT_RE = re.compile(r"^(?P<type>[a-z]+)(?:\((?P<scope>[^)]*)\))?(?P<bang>!)?: (?P<subject>.+)$")
SKIP_RE = re.compile(r"^(Merge (pull request|branch|remote-tracking branch)|Initial commit\b)")
PR_RE = re.compile(r"\s*\(#(\d+)\)$")


class ReleaseError(Exception):
    pass


def parse_version(text):
    match = VERSION_RE.match(str(text).strip())
    if not match:
        raise ReleaseError(f"'{str(text).strip()}' is geen versie in de vorm JJ.MM.patch (eventueel met -dev)")
    return match


def git(*args, cwd=ROOT):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def last_release(cwd=ROOT):
    """(versie, commit) van de vorige release in de geschiedenis van HEAD, of (None, None).

    De grens is de nieuwste commit waarin VERSION een releaseversie (zonder -dev)
    werd. Dat is de commit van `make release-voorbereiden`. We kijken bewust niet
    naar tags: een release-PR naar main wordt als squash gemerged, waardoor de tag
    op main niet in de geschiedenis van dev zit.
    """
    for commit in git("log", "--format=%H", "--", "VERSION", cwd=cwd).split():
        try:
            content = git("show", f"{commit}:VERSION", cwd=cwd).strip()
        except subprocess.CalledProcessError:
            continue  # in deze commit is VERSION verwijderd
        match = VERSION_RE.match(content)
        if match and not match.group("dev"):
            return content, commit
        if content in RENAMED_RELEASES:
            return RENAMED_RELEASES[content], commit
    return None, None


def commits_since(commit, cwd=ROOT):
    """Onderwerp en body van elke commit na `commit` (of alle commits), nieuwste eerst."""
    rev = f"{commit}..HEAD" if commit else "HEAD"
    raw = git("log", "--no-merges", "--format=%s%x1f%b%x1e", rev, cwd=cwd)
    for record in raw.split("\x1e"):
        record = record.strip("\n")
        if not record.strip():
            continue
        subject, _, body = record.partition("\x1f")
        yield subject.strip(), body


def pr_link(text):
    return PR_RE.sub(lambda m: f" ([#{m.group(1)}]({REPO_URL}/pull/{m.group(1)}))", text)


def classify(subject, body=""):
    """(sectie, regel) voor het overzicht, of (None, None) voor iets wat we niet noemen."""
    if SKIP_RE.match(subject):
        return None, None
    match = COMMIT_RE.match(subject)
    if not match:
        return "other", f"- {pr_link(subject)}"
    kind, scope, text = match.group("type"), match.group("scope"), match.group("subject")
    line = f"- **{scope}**: {pr_link(text)}" if scope else f"- {pr_link(text)}"
    if match.group("bang") or "BREAKING CHANGE" in body:
        return "breaking", line
    if kind in INTERNAL or (kind == "docs" and scope == "changelog"):
        return "internal", None
    if kind in dict(SECTIONS):
        return kind, line
    return "other", line


def released_texts(released):
    """De regels die al in een uitgebrachte versie staan, zonder PR-link."""
    return {re.sub(r" \(\[#\d+\]\([^)]*\)\)$", "", line.strip())
            for line in released.splitlines() if line.startswith("- ")}


def render_entries(commits, released=""):
    """Groepeer de commits. Een regel die al in een uitgebrachte versie staat
    (bijvoorbeeld een fix die ook op de releasebranch is gezet) tellen we niet nog eens."""
    groups = {key: [] for key, _ in SECTIONS}
    internal = 0
    seen = released_texts(released)
    for subject, body in commits:
        key, line = classify(subject, body)
        if line and re.sub(r" \(\[#\d+\]\([^)]*\)\)$", "", line) in seen:
            continue
        if key == "internal":
            internal += 1
        elif key:
            groups[key].append(line)
    parts = []
    for key, title in SECTIONS:
        if groups[key]:
            parts.append(f"### {title}\n\n" + "\n".join(groups[key]) + "\n")
    if internal:
        noun = "wijziging" if internal == 1 else "wijzigingen"
        parts.append(f"Daarnaast {internal} interne {noun} (onderhoud, tests en CI); zie de git-geschiedenis.\n")
    if not parts:
        parts.append("Nog geen wijzigingen sinds de vorige versie.\n")
    return "\n".join(parts)


def split_changelog(text):
    """(kop, sectie 'Nog niet uitgebracht' of None, de uitgebrachte versies)."""
    if not text.strip():
        return HEADER, None, ""
    start = text.find(UNRELEASED)
    first_release = re.search(r"^## \[", text, re.M)
    if start < 0:
        cut = first_release.start() if first_release else len(text)
        return text[:cut], None, text[cut:]
    after = re.search(r"^## ", text[start + len(UNRELEASED):], re.M)
    end = start + len(UNRELEASED) + after.start() if after else len(text)
    return text[:start], text[start:end], text[end:]


def build_unreleased(cwd=ROOT, released=""):
    version, commit = last_release(cwd)
    since = f"Sinds versie {version}." if version else "Alles tot nu toe; er is nog geen eerdere versie."
    return f"{UNRELEASED}\n\n{since}\n\n{render_entries(commits_since(commit, cwd), released)}\n"


def regenerate(text, cwd=ROOT):
    head, _, released = split_changelog(text)
    return head + build_unreleased(cwd, released) + released


def release_section(text, version):
    match = re.search(rf"^## \[{re.escape(version)}\][^\n]*\n(?P<body>.*?)(?=^## |\Z)", text, re.M | re.S)
    if not match:
        raise ReleaseError(f"CHANGELOG.md heeft geen sectie voor {version}")
    return match.group("body").strip() + "\n"


def prepare(text, version, date, cwd=ROOT):
    match = parse_version(version)
    if match.group("dev"):
        raise ReleaseError("een release heeft geen -dev")
    if re.search(rf"^## \[{re.escape(version)}\]", text, re.M):
        raise ReleaseError(f"CHANGELOG.md heeft al een sectie voor {version}")
    head, _, released = split_changelog(text)
    body = build_unreleased(cwd, released)[len(UNRELEASED):].strip()
    section = f"## [{version}] - {date}\n\n{SUMMARY_PLACEHOLDER}\n\n{body}\n\n"
    empty = f"{UNRELEASED}\n\nNog geen wijzigingen sinds de vorige versie.\n\n"
    return head + empty + section + released


COMPLIANCE_FILE = "docs/compliance/README.md"
COMPLIANCE_MARK = "Nagelopen voor versie:"


def check(version_text, changelog, release=False, tags=(), compliance=None):
    """Lijst met problemen; leeg betekent in orde."""
    problems = []
    try:
        match = parse_version(version_text)
    except ReleaseError as error:
        return [f"VERSION: {error}"]
    version = match.group(0)
    if not changelog.startswith("# Wijzigingsoverzicht"):
        problems.append("CHANGELOG.md begint niet met '# Wijzigingsoverzicht'")
    if UNRELEASED not in changelog:
        problems.append(f"CHANGELOG.md mist de sectie '{UNRELEASED}'")
    headings = re.findall(r"^## \[([^\]]+)\]", changelog, re.M)
    for heading in headings:
        if not VERSION_RE.match(heading) or heading.endswith("-dev"):
            problems.append(f"CHANGELOG.md: '{heading}' is geen geldige releaseversie")
    if len(set(headings)) != len(headings):
        problems.append("CHANGELOG.md noemt een versie twee keer")
    if release:
        if match.group("dev"):
            problems.append(f"VERSION is {version}; een release heeft geen -dev (gebruik 'make release-voorbereiden')")
        elif version not in headings:
            problems.append(f"CHANGELOG.md heeft geen sectie voor {version}")
        else:
            notes = release_section(changelog, version)
            if SUMMARY_PLACEHOLDER in notes:
                problems.append(f"de samenvatting in gewone taal bij {version} is nog niet geschreven")
        if f"v{version}" in tags:
            problems.append(f"de tag v{version} bestaat al")
        if compliance is not None and not re.search(rf"^{re.escape(COMPLIANCE_MARK)} {re.escape(version)}\s*$", compliance, re.M):
            problems.append(f"{COMPLIANCE_FILE} is niet nagelopen voor {version}: werk de regel '{COMPLIANCE_MARK} …' bij")
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p_check = sub.add_parser("check")
    p_check.add_argument("--release", action="store_true")
    p_log = sub.add_parser("changelog")
    p_log.add_argument("--write", action="store_true")
    p_prep = sub.add_parser("prepare")
    p_prep.add_argument("version")
    p_prep.add_argument("--date", default=datetime.date.today().isoformat())
    p_next = sub.add_parser("next-dev")
    p_next.add_argument("version")
    p_notes = sub.add_parser("notes")
    p_notes.add_argument("version")
    args = parser.parse_args(argv)

    version_file, changelog_file = ROOT / "VERSION", ROOT / "CHANGELOG.md"
    changelog = changelog_file.read_text(encoding="utf-8") if changelog_file.exists() else ""
    try:
        if args.command == "check":
            tags = git("tag", "--list").split() if args.release else ()
            compliance_file = ROOT / COMPLIANCE_FILE
            compliance = compliance_file.read_text(encoding="utf-8") if args.release and compliance_file.exists() else ("" if args.release else None)
            problems = check(version_file.read_text(encoding="utf-8"), changelog, args.release, tags, compliance)
            for problem in problems:
                print(f"fout: {problem}", file=sys.stderr)
            if not problems:
                print(f"Versie {version_file.read_text(encoding='utf-8').strip()}: VERSION en CHANGELOG.md zijn in orde")
            return 1 if problems else 0
        if args.command == "changelog":
            updated = regenerate(changelog)
            if args.write:
                changelog_file.write_text(updated, encoding="utf-8")
                print("CHANGELOG.md bijgewerkt")
            else:
                sys.stdout.write(split_changelog(updated)[1])
            return 0
        if args.command == "prepare":
            current = parse_version(version_file.read_text(encoding="utf-8"))
            if not current.group("dev"):
                # Anders telt de vorige voorbereiding als grens en wordt de lijst te kort.
                raise ReleaseError(f"VERSION is al {current.group(0)}; voorbereiden kan alleen vanaf een -dev-versie")
            changelog_file.write_text(prepare(changelog, args.version, args.date), encoding="utf-8")
            version_file.write_text(args.version + "\n", encoding="utf-8")
            print(f"VERSION is {args.version}. Schrijf nu de samenvatting in CHANGELOG.md en open een PR naar dev.")
            return 0
        if args.command == "next-dev":
            match = parse_version(args.version)
            if match.group("dev"):
                raise ReleaseError("geef de volgende versie zonder -dev")
            version_file.write_text(f"{args.version}-dev\n", encoding="utf-8")
            print(f"VERSION is {args.version}-dev")
            return 0
        if args.command == "notes":
            parse_version(args.version)
            sys.stdout.write(release_section(changelog, args.version))
            return 0
    except (ReleaseError, subprocess.CalledProcessError) as error:
        print(f"fout: {error}", file=sys.stderr)
        return 1
    return 2


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Controleer de handtekening, de herkomstverklaring en de SBOM van de images uit CI.

build.yml ondertekent elk image met cosign (zonder sleutel, via het OIDC-token
van GitHub) en zet er een ondertekende herkomstverklaring (SLSA-provenance) en
een ondertekende SBOM (CycloneDX) bij. Dit script controleert per image alle
drie, en alleen voor de digest, nooit voor een label:

    python3 scripts/controleer-images.py controleer --digests image-digests.json
    python3 scripts/controleer-images.py controleer --image ghcr.io/…@sha256:…

Een handtekening telt alleen als hij gemaakt is door build.yml in deze
repository, op een van de opgegeven branches (standaard dev en main). Een
handmatige run vanaf een andere branch telt dus niet.

Met --sbom-map schrijft het script de geverifieerde SBOM per image weg; de
release-workflow hangt die aan de GitHub-release.

    python3 scripts/controleer-images.py sbom-check sbom.cdx.json

controleert of een SBOM geldig is en klein genoeg om te ondertekenen
(images.yml doet dat op elke PR). Zie docs/images-uit-ci.md.
"""

import argparse
import json
import os
import re
import subprocess
import sys

REPOSITORY = "GovChat-NL/GovChat-NL"
WORKFLOW_PATH = ".github/workflows/build.yml"
OIDC_ISSUER = "https://token.actions.githubusercontent.com"
SBOM_PREDICATE = "https://cyclonedx.org/bom"
# actions/attest weigert een SBOM boven 16 MB.
SBOM_MAX_BYTES = 16 * 1024 * 1024
REFERENCE = re.compile(r"^(?P<image>[a-z0-9][a-z0-9._/-]*)@(?P<digest>sha256:[0-9a-f]{64})$")
BRANCH = re.compile(r"^[A-Za-z0-9._/-]+$")
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]*$")


def parse_reference(reference):
    match = REFERENCE.match(reference)
    if not match:
        raise ValueError(f"geen verwijzing met digest (image@sha256:…): {reference}")
    return match.group("image"), match.group("digest")


def identity_regex(repository, branches):
    for branch in branches:
        if not BRANCH.match(branch):
            raise ValueError(f"ongeldige branch: {branch}")
    refs = "|".join(re.escape(branch) for branch in branches)
    return f"^https://github\\.com/{re.escape(repository)}/{re.escape(WORKFLOW_PATH)}@refs/heads/({refs})$"


def cosign_command(reference, repository, branches):
    return ["cosign", "verify", reference,
            "--certificate-oidc-issuer", OIDC_ISSUER,
            "--certificate-identity-regexp", identity_regex(repository, branches),
            "--output", "json"]


def attestation_command(reference, repository, predicate_type=None, source_ref=None):
    command = ["gh", "attestation", "verify", f"oci://{reference}",
               "--repo", repository,
               "--signer-workflow", f"{repository}/{WORKFLOW_PATH}",
               "--cert-oidc-issuer", OIDC_ISSUER,
               "--deny-self-hosted-runners",
               "--format", "json"]
    if predicate_type:
        command += ["--predicate-type", predicate_type]
    if source_ref:
        command += ["--source-ref", source_ref]
    return command


def run_command(command):
    return subprocess.run(command, check=False, capture_output=True, text=True)


def sbom_from_attestation(stdout):
    results = json.loads(stdout)
    for result in results:
        statement = result.get("verificationResult", {}).get("statement", {})
        if statement.get("predicateType") == SBOM_PREDICATE and isinstance(statement.get("predicate"), dict):
            return statement["predicate"]
    raise ValueError("geen SBOM in de geverifieerde attestatie")


def verify_image(reference, repository, branches, run=run_command):
    """Geeft een lijst met fouten (leeg als alles klopt) en de SBOM terug."""
    parse_reference(reference)
    errors = []
    source_ref = f"refs/heads/{branches[0]}" if len(branches) == 1 else None

    result = run(cosign_command(reference, repository, branches))
    if result.returncode != 0:
        errors.append(f"handtekening (cosign): {last_line(result)}")

    result = run(attestation_command(reference, repository, source_ref=source_ref))
    if result.returncode != 0:
        errors.append(f"herkomstverklaring: {last_line(result)}")

    sbom = None
    result = run(attestation_command(reference, repository, SBOM_PREDICATE, source_ref))
    if result.returncode != 0:
        errors.append(f"SBOM: {last_line(result)}")
    else:
        try:
            sbom = sbom_from_attestation(result.stdout)
        except (ValueError, json.JSONDecodeError) as error:
            errors.append(f"SBOM: {error}")
    return errors, sbom


def last_line(result):
    text = (result.stderr or result.stdout or "").strip()
    return text.splitlines()[-1] if text else f"afgesloten met code {result.returncode}"


def references_from_digests(path):
    with open(path, encoding="utf-8") as handle:
        data = json.load(handle)
    images = data.get("images")
    if not isinstance(images, dict) or not images:
        raise ValueError(f"{path}: geen images")
    references = {}
    for name, entry in sorted(images.items()):
        if not NAME.match(name):
            raise ValueError(f"{path}: ongeldige naam {name!r}")
        reference = entry.get("reference", "") if isinstance(entry, dict) else ""
        parse_reference(reference)
        references[name] = reference
    return references


def check(references, repository, branches, sbom_dir=None, run=run_command, out=sys.stdout):
    failed = 0
    for name, reference in references.items():
        errors, sbom = verify_image(reference, repository, branches, run=run)
        if errors:
            failed += 1
            print(f"FOUT {name}: {reference}", file=out)
            for error in errors:
                print(f"     {error}", file=out)
            continue
        print(f"OK   {name}: handtekening, herkomstverklaring en SBOM kloppen", file=out)
        if sbom_dir:
            os.makedirs(sbom_dir, exist_ok=True)
            with open(os.path.join(sbom_dir, f"sbom-{name}.cdx.json"), "w", encoding="utf-8") as handle:
                json.dump(sbom, handle, indent=1, sort_keys=True)
                handle.write("\n")
    total = len(references)
    print(f"{total - failed} van {total} images in orde.", file=out)
    return 1 if failed else 0


def sbom_check(path, out=sys.stdout):
    size = os.path.getsize(path)
    if size > SBOM_MAX_BYTES:
        print(f"FOUT {path}: {size} bytes, meer dan {SBOM_MAX_BYTES} (grens van actions/attest)", file=out)
        return 1
    with open(path, encoding="utf-8") as handle:
        data = json.load(handle)
    if data.get("bomFormat") != "CycloneDX":
        print(f"FOUT {path}: geen CycloneDX-SBOM", file=out)
        return 1
    components = data.get("components") or []
    if not components:
        print(f"FOUT {path}: de SBOM noemt geen enkel onderdeel", file=out)
        return 1
    print(f"OK   {path}: {len(components)} onderdelen, {size} bytes", file=out)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    verify = sub.add_parser("controleer", help="handtekening, herkomstverklaring en SBOM controleren")
    source = verify.add_mutually_exclusive_group(required=True)
    source.add_argument("--digests", help="image-digests.json uit build.yml")
    source.add_argument("--image", action="append", help="verwijzing image@sha256:… (mag vaker)")
    verify.add_argument("--repository", default=REPOSITORY, help=f"standaard {REPOSITORY}")
    verify.add_argument("--branch", action="append", help="branch waarop build.yml moet hebben gedraaid (standaard dev en main)")
    verify.add_argument("--sbom-map", dest="sbom_dir", help="schrijf de geverifieerde SBOM per image in deze map")

    size = sub.add_parser("sbom-check", help="SBOM geldig en klein genoeg om te ondertekenen")
    size.add_argument("path")

    args = parser.parse_args(argv)
    if args.command == "sbom-check":
        return sbom_check(args.path)

    if args.digests:
        references = references_from_digests(args.digests)
    else:
        references = {}
        for reference in args.image:
            image, _ = parse_reference(reference)
            references[image.rsplit("/", 1)[-1]] = reference
    return check(references, args.repository, args.branch or ["dev", "main"], args.sbom_dir)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, json.JSONDecodeError) as error:
        print(f"FOUT {error}", file=sys.stderr)
        sys.exit(2)

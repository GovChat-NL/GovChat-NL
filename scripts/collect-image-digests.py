#!/usr/bin/env python3
"""Write the registry digests of the images CI built for one commit.

Used by .github/workflows/build.yml after all images are pushed. The output
(image-digests.json) says exactly which image belongs to which commit, so a
server can pull image@digest instead of building or trusting a moving tag.
The list below must match the build matrix; tests/test_build_workflow.py
checks that.
"""

import argparse
import json
import re
import subprocess
import sys

IMAGES = (
    "admin",
    "n8n-log-pruner",
    "wetten-index",
    "vector-sync",
    "openbesluitvorming-statistics",
    "openbesluitvorming-ingest",
    "document-library",
    "document-extractor",
    "tika-nl",
    "bestanden",
    "librechat-native-v0.8.8",
    "librechat-native-v0.8.9",
    "librechat-native-v0.9.0-rc1",
)

DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")


def inspect_digest(reference, run=subprocess.run):
    result = run(
        ["docker", "buildx", "imagetools", "inspect", reference, "--format", "{{json .Manifest}}"],
        check=True, capture_output=True, text=True,
    )
    digest = json.loads(result.stdout).get("digest", "")
    if not DIGEST.match(digest):
        raise ValueError(f"no valid digest for {reference}")
    return digest


def collect(registry, repository, commit, ref, inspect=inspect_digest):
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("commit must be a full SHA-1")
    base = f"{registry}/{repository.lower()}"
    images = {}
    for name in IMAGES:
        image = f"{base}-{name}"
        digest = inspect(f"{image}:{commit}")
        images[name] = {"image": image, "digest": digest, "reference": f"{image}@{digest}"}
    return {"version": 1, "commit": commit, "ref": ref, "images": images}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--registry", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args(argv)
    data = collect(args.registry, args.repository, args.commit, args.ref)
    with open(args.output, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True)
        handle.write("\n")
    for name, entry in data["images"].items():
        print(f"{name}: {entry['digest']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

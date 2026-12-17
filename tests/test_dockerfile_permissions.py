"""Own images that run as a non-root user stay readable under a strict umask.

A server that checks out the repository with umask 077 gets source files with mode
600, owned by root. COPY keeps that mode, so a container running as another user
cannot read its own code (PermissionError on /app/app.py). Every COPY from the
build context therefore sets the mode or the owner itself.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROOT_USERS = {"root", "0", "0:0", "root:root"}


def dockerfiles():
    return sorted(ROOT.glob("services/*/Dockerfile"))


def instructions(text):
    joined = re.sub(r"\\\n", " ", text)
    for line in joined.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            yield line


def runs_as_non_root(lines):
    users = [line.split(None, 1)[1].strip() for line in lines if line.upper().startswith("USER ")]
    return bool(users) and users[-1] not in ROOT_USERS


class DockerfilePermissionsTest(unittest.TestCase):
    def test_copies_from_context_set_mode_or_owner(self):
        checked = 0
        for path in dockerfiles():
            lines = list(instructions(path.read_text(encoding="utf-8")))
            if not runs_as_non_root(lines):
                continue
            checked += 1
            for index, line in enumerate(lines):
                parts = line.split()
                if parts[0].upper() not in {"COPY", "ADD"}:
                    continue
                flags = [part for part in parts[1:] if part.startswith("--")]
                if any(flag.startswith("--from") for flag in flags):
                    continue
                if any(flag.startswith(("--chmod=", "--chown=")) for flag in flags):
                    continue
                destination = parts[-1]
                later = " ".join(lines[index + 1:])
                with self.subTest(dockerfile=str(path.relative_to(ROOT)), line=line):
                    self.assertIn(f"chmod -R a+rX {destination}", later,
                                  "COPY zonder --chmod of --chown is onleesbaar voor de containergebruiker bij een strenge umask")
        self.assertGreaterEqual(checked, 5)

    def test_anonimiseren_code_is_readable_for_its_user(self):
        text = (ROOT / "services/anonimiseren/Dockerfile").read_text(encoding="utf-8")
        self.assertRegex(text, r"(?m)^COPY --chmod=0444 app\.py .* \./$")
        self.assertRegex(text, r"(?m)^USER 10001:10001$")


if __name__ == "__main__":
    unittest.main()

"""Every Dockerfile in the repository is built and checked on each pull request.

.github/workflows/images.yml builds the images from a checkout with the modes of a
strict umask and checks that the container user can read its own files. A new
Dockerfile that is not in that matrix would slip past that check.
"""
import pathlib
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "images.yml"
# Dockerfiles that are deliberately not in the matrix, with the reason.
NOT_BUILT = {
    "services/openbesluitvorming-nightly/Dockerfile": "bouwt op het ingest-image en kopieert alleen met --chown",
    "tests/document-processing/Dockerfile": "testimage dat als root draait; geen onderdeel van de stack",
}


def dockerfiles():
    found = set()
    for pattern in ("**/Dockerfile", "**/*.Dockerfile"):
        for path in ROOT.glob(pattern):
            if "node_modules" in path.parts or ".git" in path.parts:
                continue
            found.add(path.relative_to(ROOT).as_posix())
    return found


class ImagesWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.workflow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
        self.images = self.workflow["jobs"]["build"]["strategy"]["matrix"]["image"]

    def test_every_dockerfile_is_built_on_pull_requests(self):
        built = {entry["file"].removeprefix("./") for entry in self.images}
        missing = dockerfiles() - built - set(NOT_BUILT)
        self.assertFalse(missing, f"Voeg toe aan {WORKFLOW.name} of aan NOT_BUILT met een reden: {sorted(missing)}")
        for name in NOT_BUILT:
            self.assertTrue((ROOT / name).exists(), f"{name} bestaat niet meer; haal het uit NOT_BUILT")

    def test_every_image_checks_paths(self):
        for entry in self.images:
            with self.subTest(image=entry["name"]):
                self.assertIn("user", entry)
                self.assertTrue(entry["paths"].split())
                self.assertTrue(all(path.startswith("/") for path in entry["paths"].split()))

    def test_runs_on_pull_requests_without_push_or_write_permissions(self):
        triggers = self.workflow.get("on") or self.workflow.get(True)
        self.assertIn("pull_request", triggers)
        self.assertEqual(self.workflow["permissions"], {"contents": "read"})
        steps = self.workflow["jobs"]["build"]["steps"]
        self.assertTrue(any("chmod -R go-rwx" in step.get("run", "") for step in steps))
        self.assertFalse(any("push" in str(step.get("with", {})) for step in steps))


if __name__ == "__main__":
    unittest.main()

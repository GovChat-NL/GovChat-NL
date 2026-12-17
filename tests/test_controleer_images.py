"""scripts/controleer-images.py: handtekening, herkomst en SBOM van de images uit CI."""

import importlib.util
import io
import json
import os
import pathlib
import re
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("controleer_images", ROOT / "scripts" / "controleer-images.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)

DIGEST = "sha256:" + "c" * 64
REFERENCE = f"ghcr.io/govchat-nl/govchat-nl-admin@{DIGEST}"
SBOM = {"bomFormat": "CycloneDX", "specVersion": "1.6", "components": [{"name": "express", "version": "5.1.0"}]}


class Result:
    def __init__(self, returncode=0, stdout="", stderr=""):
        self.returncode, self.stdout, self.stderr = returncode, stdout, stderr


def sbom_output(predicate=SBOM, predicate_type=checker.SBOM_PREDICATE):
    return json.dumps([{"verificationResult": {"statement": {"predicateType": predicate_type, "predicate": predicate}}}])


class FakeRunner:
    def __init__(self, fail=()):
        self.fail = set(fail)
        self.commands = []

    def __call__(self, command):
        self.commands.append(command)
        kind = "cosign" if command[0] == "cosign" else ("sbom" if checker.SBOM_PREDICATE in command else "provenance")
        if kind in self.fail:
            return Result(1, stderr=f"{kind} kapot\nnone of the attestations matched")
        return Result(0, stdout=sbom_output() if kind == "sbom" else "[]")


class IdentityTest(unittest.TestCase):
    def test_only_build_workflow_on_the_given_branches(self):
        pattern = re.compile(checker.identity_regex("GovChat-NL/GovChat-NL", ["dev", "main"]))
        base = "https://github.com/GovChat-NL/GovChat-NL/.github/workflows/"
        self.assertTrue(pattern.match(base + "build.yml@refs/heads/main"))
        self.assertTrue(pattern.match(base + "build.yml@refs/heads/dev"))
        self.assertFalse(pattern.match(base + "build.yml@refs/heads/feature"))
        self.assertFalse(pattern.match(base + "build.yml@refs/heads/main-hack"))
        self.assertFalse(pattern.match(base + "images.yml@refs/heads/main"))
        self.assertFalse(pattern.match("https://github.com/Ander/GovChat-NL/.github/workflows/build.yml@refs/heads/main"))
        self.assertFalse(pattern.match(base + "buildXyml@refs/heads/main"))

    def test_refuses_odd_branch_names(self):
        with self.assertRaises(ValueError):
            checker.identity_regex("GovChat-NL/GovChat-NL", ["main|.*"])

    def test_only_digests_never_tags(self):
        self.assertEqual(checker.parse_reference(REFERENCE), ("ghcr.io/govchat-nl/govchat-nl-admin", DIGEST))
        for bad in ("ghcr.io/govchat-nl/govchat-nl-admin:main", "ghcr.io/x@sha256:abc", "", f"{REFERENCE} --x"):
            with self.assertRaises(ValueError, msg=bad):
                checker.parse_reference(bad)


class VerifyTest(unittest.TestCase):
    def test_all_three_checks_pass(self):
        run = FakeRunner()
        errors, sbom = checker.verify_image(REFERENCE, "GovChat-NL/GovChat-NL", ["dev", "main"], run=run)
        self.assertEqual(errors, [])
        self.assertEqual(sbom, SBOM)
        cosign, provenance, sbom_cmd = run.commands
        self.assertEqual(cosign[:3], ["cosign", "verify", REFERENCE])
        self.assertIn("--certificate-identity-regexp", cosign)
        self.assertEqual(provenance[:4], ["gh", "attestation", "verify", f"oci://{REFERENCE}"])
        self.assertIn("GovChat-NL/GovChat-NL/.github/workflows/build.yml", provenance)
        self.assertIn("--deny-self-hosted-runners", provenance)
        self.assertNotIn("--predicate-type", provenance)
        self.assertNotIn("--source-ref", provenance)
        self.assertIn(checker.SBOM_PREDICATE, sbom_cmd)

    def test_single_branch_pins_source_ref(self):
        run = FakeRunner()
        checker.verify_image(REFERENCE, "GovChat-NL/GovChat-NL", ["main"], run=run)
        for command in run.commands[1:]:
            self.assertEqual(command[command.index("--source-ref") + 1], "refs/heads/main")

    def test_each_failure_is_reported(self):
        for kind, label in (("cosign", "handtekening"), ("provenance", "herkomstverklaring"), ("sbom", "SBOM")):
            errors, _ = checker.verify_image(REFERENCE, "GovChat-NL/GovChat-NL", ["main"], run=FakeRunner(fail={kind}))
            self.assertEqual(len(errors), 1, kind)
            self.assertTrue(errors[0].startswith(label), errors)
            self.assertIn("none of the attestations matched", errors[0])

    def test_sbom_with_other_predicate_is_refused(self):
        with self.assertRaises(ValueError):
            checker.sbom_from_attestation(sbom_output(predicate_type="https://slsa.dev/provenance/v1"))


class CheckTest(unittest.TestCase):
    def write_digests(self, folder, reference=REFERENCE):
        path = os.path.join(folder, "image-digests.json")
        data = {"version": 1, "commit": "a" * 40, "ref": "main",
                "images": {"admin": {"image": "x", "digest": DIGEST, "reference": reference}}}
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        return path

    def test_writes_verified_sboms_and_exit_code(self):
        with tempfile.TemporaryDirectory() as folder:
            references = checker.references_from_digests(self.write_digests(folder))
            out = io.StringIO()
            sboms = os.path.join(folder, "sboms")
            self.assertEqual(checker.check(references, "GovChat-NL/GovChat-NL", ["main"], sboms, run=FakeRunner(), out=out), 0)
            with open(os.path.join(sboms, "sbom-admin.cdx.json"), encoding="utf-8") as handle:
                self.assertEqual(json.load(handle), SBOM)
            self.assertIn("1 van 1 images in orde", out.getvalue())

            out = io.StringIO()
            self.assertEqual(checker.check(references, "GovChat-NL/GovChat-NL", ["main"], run=FakeRunner(fail={"cosign"}), out=out), 1)
            self.assertIn("FOUT admin", out.getvalue())

    def test_digest_file_with_a_tag_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(ValueError):
                checker.references_from_digests(self.write_digests(folder, "ghcr.io/govchat-nl/govchat-nl-admin:main"))


class SbomCheckTest(unittest.TestCase):
    def check(self, content):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "sbom.cdx.json")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(content)
            out = io.StringIO()
            return checker.sbom_check(path, out=out), out.getvalue()

    def test_valid_sbom(self):
        code, out = self.check(json.dumps(SBOM))
        self.assertEqual(code, 0, out)
        self.assertIn("1 onderdelen", out)

    def test_refuses_empty_wrong_or_too_large(self):
        self.assertEqual(self.check(json.dumps({"bomFormat": "CycloneDX", "components": []}))[0], 1)
        self.assertEqual(self.check(json.dumps({"spdxVersion": "SPDX-2.3"}))[0], 1)
        original = checker.SBOM_MAX_BYTES
        checker.SBOM_MAX_BYTES = 10
        try:
            code, out = self.check(json.dumps(SBOM))
        finally:
            checker.SBOM_MAX_BYTES = original
        self.assertEqual(code, 1)
        self.assertIn("grens van actions/attest", out)


if __name__ == "__main__":
    unittest.main()

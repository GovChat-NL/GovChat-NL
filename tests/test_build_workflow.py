"""The image build workflow builds every image the stack makes itself."""

import importlib.util
import json
import pathlib
import re
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "build.yml"


def load_collector():
    spec = importlib.util.spec_from_file_location("collect_image_digests", ROOT / "scripts" / "collect-image-digests.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BuildWorkflowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
        cls.matrix = cls.workflow["jobs"]["build"]["strategy"]["matrix"]["image"]
        cls.collector = load_collector()

    def test_runs_on_dev_and_main_pushes_only(self):
        triggers = self.workflow[True]  # PyYAML reads the key "on" as True
        self.assertEqual(triggers["push"]["branches"], ["dev", "main"])
        self.assertNotIn("pull_request", triggers)
        self.assertNotIn("pull_request_target", triggers)

    def test_permissions_are_minimal(self):
        self.assertEqual(self.workflow["permissions"], {})
        self.assertEqual(self.workflow["jobs"]["build"]["permissions"], {
            "contents": "read", "packages": "write",
            "id-token": "write", "attestations": "write", "security-events": "write"})
        self.assertEqual(self.workflow["jobs"]["digests"]["permissions"], {"contents": "read", "packages": "read"})

    def test_matrix_matches_digest_collector(self):
        self.assertEqual([entry["name"] for entry in self.matrix], list(self.collector.IMAGES))

    def test_every_matrix_entry_points_at_an_existing_dockerfile(self):
        for entry in self.matrix:
            self.assertTrue((ROOT / entry["context"]).is_dir(), entry["name"])
            self.assertTrue((ROOT / entry["file"]).is_file(), entry["name"])

    def test_every_local_compose_build_is_in_the_matrix(self):
        built = {(str((ROOT / e["context"]).resolve()), str((ROOT / e["file"]).resolve())) for e in self.matrix}
        compose_files = ["docker-compose.yml", "docker-compose.document-library.yml", "docker-compose.tika-upload.yml", "docker-compose.manual-native-build.yml"]
        external = {"n8n-openai-bridge"}  # built from its own repository
        for name in compose_files:
            services = yaml.safe_load((ROOT / name).read_text(encoding="utf-8"))["services"]
            for service, config in services.items():
                build = config.get("build")
                if not build or service in external:
                    continue
                context = build if isinstance(build, str) else build["context"]
                dockerfile = "Dockerfile" if isinstance(build, str) else build.get("dockerfile", "Dockerfile")
                pair = (str((ROOT / context).resolve()), str((ROOT / context / dockerfile).resolve()))
                self.assertIn(pair, built, f"{name}: {service}")

    def test_actions_are_pinned_to_a_commit(self):
        text = WORKFLOW.read_text(encoding="utf-8")
        for uses in re.findall(r"uses:\s*(\S+)", text):
            self.assertRegex(uses, r"@[0-9a-f]{40}$")
        self.assertEqual(text.count("persist-credentials: false"), 2)

    def test_docker_ignores_the_runner_credentials_before_any_login(self):
        # The runner's ~/.docker/config.json holds Docker Hub credentials that are not
        # this project's; when Docker Hub rejects them every build fails (401, then 429).
        for job in ("build", "digests"):
            names = [step.get("uses", step.get("name")) for step in self.workflow["jobs"][job]["steps"]]
            anon = names.index("Docker Hub anoniem")
            login = [i for i, uses in enumerate(names) if str(uses).startswith("docker/login-action@")][0]
            self.assertLess(anon, login, job)
        images = yaml.safe_load((ROOT / ".github" / "workflows" / "images.yml").read_text(encoding="utf-8"))
        names = [step.get("name") for step in images["jobs"]["build"]["steps"]]
        self.assertLess(names.index("Docker Hub anoniem"), names.index("Bouwen"))
        for path in (ROOT / ".github" / "workflows").glob("*.yml"):
            for job, config in yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"].items():
                for step in config.get("steps", []):
                    if step.get("name") == "Docker Hub anoniem":
                        # Clear the default file; never move DOCKER_CONFIG, because actions/attest
                        # only reads the ghcr.io login from ~/.docker/config.json.
                        self.assertIn('''echo '{}' > "$HOME/.docker/config.json"''', step["run"], f"{path.name}:{job}")
                        self.assertNotIn("DOCKER_CONFIG", step["run"], f"{path.name}:{job}")

    def test_docker_hub_login_is_optional_and_keeps_the_token_out_of_the_command(self):
        # A read-only token raises Docker Hub's pull limit; without secrets (forks,
        # Dependabot) the step does nothing and pulls stay anonymous.
        found = set()
        for path in (ROOT / ".github" / "workflows").glob("*.yml"):
            for job, config in yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"].items():
                steps = config.get("steps", [])
                for index, step in enumerate(steps):
                    if step.get("name") != "Docker Hub anoniem":
                        continue
                    found.add((path.name, job))
                    login = steps[index + 1]
                    self.assertEqual(login.get("name"), "Docker Hub-login", f"{path.name}:{job}")
                    self.assertEqual(login["env"], {"DOCKERHUB_USERNAME": "${{ secrets.DOCKERHUB_USERNAME }}",
                                                    "DOCKERHUB_TOKEN": "${{ secrets.DOCKERHUB_TOKEN }}"})
                    self.assertNotIn("secrets.", login["run"], f"{path.name}:{job}")
                    self.assertIn('if [ -n "$DOCKERHUB_USERNAME" ] && [ -n "$DOCKERHUB_TOKEN" ]', login["run"])
                    self.assertIn("--password-stdin", login["run"])
                    self.assertIn("docker login docker.io", login["run"])
        # The regression snapshot holds only some workflows; build.yml is always there.
        self.assertLessEqual({("build.yml", "build"), ("build.yml", "digests")}, found)

    def steps(self):
        return self.workflow["jobs"]["build"]["steps"]

    def step(self, name):
        found = [step for step in self.steps() if step.get("name") == name]
        self.assertEqual(len(found), 1, name)
        return found[0]

    def test_every_image_is_signed_attested_and_scanned_by_digest(self):
        names = [step.get("name") for step in self.steps()]
        order = ["Build and push", "Sign image (cosign, keyless)", "Attest build provenance",
                 "Generate SBOM (CycloneDX)", "Attest SBOM", "Scan for known vulnerabilities (Grype)",
                 "Vulnerabilities to the Security tab"]
        self.assertEqual([name for name in names if name in order], order)

        sign = self.step("Sign image (cosign, keyless)")
        self.assertEqual(sign["run"], 'cosign sign --yes "${IMAGE}@${DIGEST}"')
        self.assertEqual(sign["env"]["DIGEST"], "${{ steps.push.outputs.digest }}")

        for name in ("Attest build provenance", "Attest SBOM"):
            attest = self.step(name)["with"]
            self.assertEqual(attest["subject-digest"], "${{ steps.push.outputs.digest }}", name)
            self.assertIs(attest["push-to-registry"], True, name)
        self.assertEqual(self.step("Attest SBOM")["with"]["sbom-path"], "sbom.cdx.json")
        self.assertNotIn("sbom-path", self.step("Attest build provenance")["with"])

        sbom = self.step("Generate SBOM (CycloneDX)")["with"]
        self.assertTrue(sbom["image"].endswith("@${{ steps.push.outputs.digest }}"))
        self.assertEqual(sbom["format"], "cyclonedx-json")

        scan = self.step("Scan for known vulnerabilities (Grype)")["with"]
        self.assertEqual(scan["sbom"], "sbom.cdx.json")
        upload = self.step("Vulnerabilities to the Security tab")["with"]
        self.assertEqual(upload["sarif_file"], scan["output-file"])
        self.assertEqual(upload["category"], "image-${{ matrix.image.name }}")

    def test_pr_build_checks_the_same_sbom(self):
        images = yaml.safe_load((ROOT / ".github" / "workflows" / "images.yml").read_text(encoding="utf-8"))
        steps = {step.get("name"): step for step in images["jobs"]["build"]["steps"]}
        sbom = steps["SBOM maken (CycloneDX)"]
        self.assertEqual(sbom["uses"], self.step("Generate SBOM (CycloneDX)")["uses"])
        self.assertEqual(sbom["with"]["format"], "cyclonedx-json")
        self.assertIn("controleer-images.py sbom-check sbom.cdx.json", steps["SBOM is geldig en klein genoeg om te ondertekenen"]["run"])

    def test_weekly_rescan_covers_every_image(self):
        path = ROOT / ".github" / "workflows" / "images-scannen.yml"
        rescan = yaml.safe_load(path.read_text(encoding="utf-8"))
        triggers = rescan[True]
        self.assertIn("schedule", triggers)
        self.assertNotIn("pull_request", triggers)
        self.assertEqual(rescan["permissions"], {})
        job = rescan["jobs"]["scan"]
        self.assertEqual(job["permissions"], {"contents": "read", "packages": "read", "security-events": "write"})
        self.assertEqual(job["strategy"]["matrix"]["image"], list(self.collector.IMAGES))
        upload = [step for step in job["steps"] if "upload-sarif" in step.get("uses", "")][0]
        self.assertEqual(upload["with"]["category"], "image-${{ matrix.image }}")
        for uses in re.findall(r"uses:\s*(\S+)", path.read_text(encoding="utf-8")):
            self.assertRegex(uses, r"@[0-9a-f]{40}$")

    def test_release_checks_images_of_main_before_tagging(self):
        release = yaml.safe_load((ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8"))
        check = release["jobs"]["controleren"]
        self.assertEqual(check["permissions"], {"contents": "read", "packages": "read", "attestations": "read"})
        runs = "\n".join(step.get("run", "") for step in check["steps"])
        self.assertIn("scripts/controleer-images.py controleer", runs)
        self.assertIn("--branch main", runs)
        publish = "\n".join(step.get("run", "") for step in release["jobs"]["uitbrengen"]["steps"])
        self.assertIn("release-images/image-digests.json", publish)

    def test_collect_writes_digest_references(self):
        commit = "a" * 40
        digest = "sha256:" + "b" * 64
        seen = []

        def inspect(reference):
            seen.append(reference)
            return digest

        data = self.collector.collect("ghcr.io", "GovChat-NL/GovChat-NL", commit, "dev", inspect=inspect)
        self.assertEqual(data["commit"], commit)
        self.assertEqual(set(data["images"]), set(self.collector.IMAGES))
        self.assertEqual(seen[0], f"ghcr.io/govchat-nl/govchat-nl-admin:{commit}")
        self.assertEqual(data["images"]["admin"]["reference"], f"ghcr.io/govchat-nl/govchat-nl-admin@{digest}")
        json.dumps(data)

    def test_collect_refuses_bad_input(self):
        with self.assertRaises(ValueError):
            self.collector.collect("ghcr.io", "x/y", "dev", "dev", inspect=lambda ref: "sha256:" + "b" * 64)

        class Result:
            stdout = json.dumps({"digest": "latest"})

        with self.assertRaises(ValueError):
            self.collector.inspect_digest("ghcr.io/x/y:z", run=lambda *a, **k: Result())


if __name__ == "__main__":
    unittest.main()

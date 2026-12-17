"""Offline deployment/docs regressions. Compose config only; never real .env."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
OVERLAY = "docker-compose.document-library.yml"
WATCH = "docker-compose.document-library-watch.yml"
SYSTEM_ENV = ("PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP",
              "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramData", "HOMEDRIVE", "HOMEPATH")


def synthetic_settings():
    """Populate only public examples, replacing credentials with synthetic values.

    Also used by the regression runner to redirect legacy Compose helpers away
    from their checked-in example to an explicit temporary synthetic env file.
    Never inspect a real/private environment or override file.
    """
    settings = {}
    for line in (ROOT / ".env.example").read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z][A-Z0-9_]*)=(.*)$", line)
        if not match:
            continue
        key, value = match.groups()
        if value.startswith(("'", '"')):
            value = value[1:value.rfind(value[0])]
        else:
            value = value.split(" #", 1)[0].strip()
        if key.endswith(("_TOKEN", "_SECRET", "_PASSWORD", "_PASS", "_KEY", "_IV")):
            value = "synthetic-" + key.lower().replace("_", "-") + "-" + "x" * 32
        settings[key] = value
    settings.update({
        "PUBLIC_BASE_URL": "http://localhost:3080",
        "LITELLM_URL": "http://litellm:4000",
        "DOCUMENT_LIBRARY_STATE_PATH": str(Path(tempfile.gettempdir()) / "govchat-synthetic-state"),
        "DOCUMENT_LIBRARY_WATCH_PATH": str(Path(tempfile.gettempdir()) / "govchat-synthetic-watch"),
        "DOCUMENT_LIBRARY_ADMIN_TOKEN": "synthetic-admin-" + "a" * 32,
        "DOCUMENT_LIBRARY_TOOL_TOKEN": "synthetic-tool-" + "b" * 32,
        "DOCUMENT_LIBRARY_LITELLM_TOKEN": "synthetic-embedding-" + "c" * 32,
        "DOCUMENT_LIBRARY_SUMMARY_MODEL": "synthetic-summary-model",
        "DOCUMENT_LIBRARY_QDRANT_TOKEN": "synthetic-vector-" + "d" * 32,
        "GOVCHAT_UTILITY_API_TOKEN": "synthetic-utility-" + "e" * 32,
    })
    return settings


def write_synthetic_env(path, settings):
    # JSON-style quoting supported by Compose dotenv; forward slashes on Windows.
    path.write_text("\n".join(f"{key}={json.dumps(str(value).replace(chr(92), '/'))}"
                              for key, value in settings.items()) + "\n", encoding="utf-8")


@unittest.skipUnless(shutil.which("docker"), "Docker Compose CLI required (config only)")
class DocumentLibraryComposeTests(unittest.TestCase):
    def config(self, *files, profiles=("*",), settings=None, check=True):
        values = synthetic_settings()
        values.update(settings or {})
        with tempfile.TemporaryDirectory(prefix="govchat-library-config-") as directory:
            env_file = Path(directory) / "synthetic.env"
            write_synthetic_env(env_file, values)
            args = ["docker", "compose", "--env-file", str(env_file),
                    "--project-name", "govchat-library-config-test", "-f", str(ROOT / "docker-compose.yml")]
            for file in files:
                args.extend(["-f", str(ROOT / file)])
            for profile in profiles:
                args.extend(["--profile", profile])
            args.extend(["config", "--format", "json"])
            # No ambient COMPOSE_*, DOCKER_*, credentials or deployment toggles.
            env = {key: os.environ[key] for key in SYSTEM_ENV if key in os.environ}
            result = subprocess.run(args, cwd=ROOT, env=env, capture_output=True,
                                    encoding="utf-8", timeout=60)
        if not check:
            return result
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_base_never_contains_library_or_library_credentials(self):
        services = self.config()["services"]
        self.assertNotIn("document-library", services)
        for service in services.values():
            self.assertFalse(any(key.startswith("DOCUMENT_LIBRARY_") for key in service.get("environment", {})))

    def test_overlay_requires_explicit_profile(self):
        self.assertNotIn("document-library", self.config(OVERLAY, profiles=())["services"])
        service = self.config(OVERLAY, profiles=("document-library",))["services"]["document-library"]
        self.assertEqual(service["profiles"], ["document-library"])

    def test_upload_only_cannot_scan_even_with_ambient_watch_setting(self):
        service = self.config(OVERLAY, settings={"DOCUMENT_LIBRARY_WATCH_DIR": "/unsafe"})["services"]["document-library"]
        self.assertEqual(service["environment"]["DOCUMENT_LIBRARY_WATCH_DIR"], "")
        self.assertEqual([volume["target"] for volume in service["volumes"]], ["/data"])

    def test_watch_requires_its_separate_profile_and_readonly_flat_mount(self):
        self.assertNotIn("document-library", self.config(OVERLAY, WATCH, profiles=("document-library",))["services"])
        service = self.config(OVERLAY, WATCH, profiles=("document-library-watch",))["services"]["document-library"]
        self.assertEqual(service["profiles"], ["document-library-watch"])
        self.assertEqual(service["environment"]["DOCUMENT_LIBRARY_WATCH_DIR"], "/watch")
        self.assertEqual(service["environment"]["DOCUMENT_LIBRARY_STABLE_SECONDS"], "10")
        self.assertEqual(service["environment"]["DOCUMENT_LIBRARY_SCAN_SECONDS"], "5")
        mounts = {volume["target"]: volume for volume in service["volumes"]}
        self.assertEqual(set(mounts), {"/data", "/watch"})
        self.assertTrue(mounts["/watch"]["read_only"])
        self.assertFalse(mounts["/watch"].get("bind", {}).get("create_host_path", False))

    def test_required_settings_fail_closed_even_without_profile(self):
        for key in ("DOCUMENT_LIBRARY_STATE_PATH", "DOCUMENT_LIBRARY_ADMIN_TOKEN",
                    "DOCUMENT_LIBRARY_TOOL_TOKEN", "DOCUMENT_LIBRARY_LITELLM_TOKEN", "DOCUMENT_LIBRARY_SUMMARY_MODEL"):
            with self.subTest(key=key):
                result = self.config(OVERLAY, profiles=(), settings={key: ""}, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(key, result.stderr)
        result = self.config(OVERLAY, WATCH, settings={"DOCUMENT_LIBRARY_WATCH_PATH": ""}, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("DOCUMENT_LIBRARY_WATCH_PATH", result.stderr)

    def test_internal_nonroot_hardening_and_resource_limits(self):
        service = self.config(OVERLAY)["services"]["document-library"]
        self.assertEqual(service["user"], "10001:10001")
        self.assertTrue(service["read_only"])
        self.assertEqual(service["cap_drop"], ["ALL"])
        self.assertIn("no-new-privileges:true", service["security_opt"])
        self.assertNotIn("ports", service)
        self.assertEqual(service["expose"], ["8090"])
        self.assertEqual(set(service["networks"]), {"librechat-net"})
        self.assertEqual(int(service["mem_limit"]), 512 * 1024 * 1024)
        self.assertEqual(service["memswap_limit"], service["mem_limit"])
        self.assertEqual(float(service["cpus"]), 1)
        self.assertEqual(service["pids_limit"], 64)
        self.assertIn("noexec", service["tmpfs"][0])
        self.assertNotIn("privileged", service)
        self.assertNotIn("network_mode", service)

    def test_explicit_durable_bind_and_pinned_existing_build(self):
        service = self.config(OVERLAY)["services"]["document-library"]
        mount = service["volumes"][0]
        self.assertEqual(mount["type"], "bind")
        self.assertEqual(mount["target"], "/data")
        self.assertFalse(mount.get("read_only", False))
        self.assertFalse(mount.get("bind", {}).get("create_host_path", False))
        self.assertNotIn(ROOT.as_posix().lower(), mount["source"].lower())
        self.assertTrue(service["build"]["context"].replace("\\", "/").endswith("/services/document-library"))
        self.assertEqual(service["build"]["dockerfile"], "Dockerfile")
        dockerfile = (ROOT / "services/document-library/Dockerfile").read_text()
        self.assertIn("FROM python:3.14.11-slim@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e", dockerfile)

    def test_healthy_existing_dependencies_and_authenticated_health(self):
        services = self.config(OVERLAY)["services"]
        service = services["document-library"]
        self.assertEqual(set(service["depends_on"]), {"tika", "litellm", "qdrant"})
        self.assertTrue(all(dep["condition"] == "service_healthy" for dep in service["depends_on"].values()))
        self.assertIn("DOCUMENT_LIBRARY_TOOL_TOKEN", service["healthcheck"]["test"][-1])
        self.assertIn("Authorization", service["healthcheck"]["test"][-1])
        self.assertIn("9998", services["tika"]["healthcheck"]["test"][-1])

    def test_existing_services_and_networks_are_not_silently_reconfigured(self):
        base, configured = self.config(), self.config(OVERLAY)
        self.assertEqual(base["networks"], configured["networks"])
        self.assertEqual(base["volumes"], configured["volumes"])
        for name, service in base["services"].items():
            actual = dict(configured["services"][name])
            if name == "tika":
                actual.pop("healthcheck")
            elif name in ("govchat-overlay-admin", "n8n", "n8n-runners"):
                actual["environment"] = dict(actual["environment"])
                actual["environment"] = {key: value for key, value in actual["environment"].items()
                                         if not key.startswith("DOCUMENT_LIBRARY_")}
                actual["environment"]["API_PROXY_TOKEN"] = service["environment"]["API_PROXY_TOKEN"]
            with self.subTest(service=name):
                self.assertEqual(service, actual)

    def test_gateway_current_names_and_backend_credentials_never_reach_workflows(self):
        services = self.config(OVERLAY)["services"]
        admin = services["govchat-overlay-admin"]["environment"]
        backend = services["document-library"]["environment"]
        self.assertEqual(admin["DOCUMENT_LIBRARY_URL"], "http://document-library:8090")
        for key in ("DOCUMENT_LIBRARY_ADMIN_TOKEN", "DOCUMENT_LIBRARY_TOOL_TOKEN", "DOCUMENT_LIBRARY_MAX_BYTES"):
            self.assertEqual(admin[key], backend[key])
        self.assertNotEqual(admin["DOCUMENT_LIBRARY_ADMIN_TOKEN"], admin["DOCUMENT_LIBRARY_TOOL_TOKEN"])
        self.assertNotIn("DOCUMENT_LIBRARY_LITELLM_TOKEN", admin)
        self.assertNotIn("DOCUMENT_LIBRARY_QDRANT_TOKEN", admin)
        self.assertNotIn("DOCUMENT_LIBRARY_SUMMARY_MODEL", admin)
        self.assertEqual(backend["DOCUMENT_LIBRARY_SUMMARY_URL"], "http://litellm:4000/v1/chat/completions")
        self.assertEqual(backend["DOCUMENT_LIBRARY_SUMMARY_MODEL"], "synthetic-summary-model")
        self.assertEqual(backend["DOCUMENT_LIBRARY_SUMMARY_INPUT_CHARS"], "24000")
        for name in ("n8n", "n8n-runners", "n8n-bootstrap"):
            self.assertFalse(any(key.startswith("DOCUMENT_LIBRARY_") for key in services[name]["environment"]))

    def test_utility_alias_precedence_is_consistent_in_all_consumers(self):
        keys = ("GOVCHAT_UTILITY_API_TOKEN", "API_PROXY_TOKEN", "CRAWLER_INTERNAL_TOKEN")
        for index, selected in enumerate(keys):
            values = {key: ("" if number < index else "synthetic-" + key.lower()) for number, key in enumerate(keys)}
            with self.subTest(selected=selected):
                services = self.config(OVERLAY, settings=values)["services"]
                for name in ("govchat-overlay-admin", "n8n", "n8n-runners"):
                    self.assertEqual(services[name]["environment"]["API_PROXY_TOKEN"], values[selected])

    def test_shared_webhook_token_is_never_a_fallback_for_the_utility_token(self):
        values = {"GOVCHAT_UTILITY_API_TOKEN": "", "API_PROXY_TOKEN": "", "CRAWLER_INTERNAL_TOKEN": "",
                  "N8N_WEBHOOK_TOKEN": "synthetic-shared-webhook-token"}
        services = self.config(OVERLAY, settings=values)["services"]
        for name in ("govchat-overlay-admin", "n8n", "n8n-runners"):
            self.assertEqual(services[name]["environment"]["API_PROXY_TOKEN"], "")
            self.assertEqual(services[name]["environment"]["CRAWLER_INTERNAL_TOKEN"], "")

    def test_limits_model_collection_and_private_gateway_origin_are_configurable(self):
        values = {"DOCUMENT_LIBRARY_MAX_BYTES": "5242880", "DOCUMENT_LIBRARY_DIMENSIONS": "1536",
                  "DOCUMENT_LIBRARY_MODEL": "synthetic-model", "DOCUMENT_LIBRARY_COLLECTION": "govchat_central_documents_review",
                  "DOCUMENT_LIBRARY_SUMMARY_MODEL": "synthetic-chat", "DOCUMENT_LIBRARY_SUMMARY_INPUT_CHARS": "12000",
                  "DOCUMENT_LIBRARY_URL": "http://document-library:8090", "GOVCHAT_NETWORK_NAME": "synthetic-reused-network",
                  "GOVCHAT_NETWORK_EXTERNAL": "true"}
        config = self.config(OVERLAY, settings=values)
        backend = config["services"]["document-library"]["environment"]
        for key in ("DOCUMENT_LIBRARY_MAX_BYTES", "DOCUMENT_LIBRARY_DIMENSIONS", "DOCUMENT_LIBRARY_MODEL", "DOCUMENT_LIBRARY_COLLECTION", "DOCUMENT_LIBRARY_SUMMARY_MODEL", "DOCUMENT_LIBRARY_SUMMARY_INPUT_CHARS"):
            self.assertEqual(backend[key], values[key])
        self.assertEqual(config["services"]["govchat-overlay-admin"]["environment"]["DOCUMENT_LIBRARY_MAX_BYTES"], "5242880")
        self.assertEqual(config["networks"]["librechat-net"]["name"], "synthetic-reused-network")
        self.assertTrue(config["networks"]["librechat-net"]["external"])


class DocumentLibraryDocumentationTests(unittest.TestCase):
    def text(self, name):
        return (ROOT / name).read_text(encoding="utf-8")

    def test_example_is_safe_and_never_activates_profiles(self):
        example = self.text(".env.document-library.example")
        values = dict(re.findall(r"^([A-Z_]+)=(.*)$", example, re.M))
        for key in ("DOCUMENT_LIBRARY_ADMIN_TOKEN", "DOCUMENT_LIBRARY_TOOL_TOKEN", "DOCUMENT_LIBRARY_LITELLM_TOKEN",
                    "DOCUMENT_LIBRARY_QDRANT_TOKEN", "DOCUMENT_LIBRARY_STATE_PATH", "DOCUMENT_LIBRARY_WATCH_PATH", "GOVCHAT_UTILITY_API_TOKEN"):
            self.assertEqual(values[key], "")
        self.assertNotIn("COMPOSE_PROFILES", values)
        self.assertNotIn("COMPOSE_FILE", values)
        self.assertEqual(values["DOCUMENT_LIBRARY_SUMMARY_MODEL"], "")
        self.assertIn("!/.env.document-library.example", self.text(".gitignore"))
        self.assertIn(".env.document-library.example", self.text(".env.example"))

    def test_docs_link_real_sources_and_navigation(self):
        docs = ("docs/document-library.md", "docs/document-library-user-guide.md")
        for name in docs:
            for link in re.findall(r"\]\(([^)]+)\)", self.text(name)):
                if "://" in link or link.startswith("#"):
                    continue
                path = re.sub(r":\d+$", "", link.split("#", 1)[0])
                with self.subTest(document=name, link=link):
                    self.assertTrue((ROOT / name).parent.joinpath(path).is_file())
        for name in ("README.md", "UPGRADE.md", "agents/README.md", "docs/configurable-manual.md"):
            self.assertIn("document-library.md", self.text(name))
            self.assertIn("document-library-user-guide.md", self.text(name))
        source = json.loads(self.text("docs/manual-content.json"))
        topics = [item for section in source for item in section["items"]
                  if item["id"] == "tools-document-library"]
        self.assertEqual(len(topics), 1)
        self.assertEqual(topics[0]["requires"], ["document_library"])
        for folder in ("overlay/defaults", "services/admin-overlay/admin/defaults"):
            self.assertEqual(json.loads(self.text(f"{folder}/manual.json"))["sections"], source)
        self.assertIn("docs/manual-content.json", self.text("scripts/build-manual-content.py"))
        self.assertIn("manual-content.json", self.text(docs[1]))

    def test_operator_covers_auth_state_parser_and_recovery_boundaries(self):
        guide = self.text("docs/document-library.md")
        for phrase in ("disabled by default", "10001:10001", "outside the checkout", "create", "read-only",
                       "no per-document or per-user grants", "CSRF", "API_PROXY_TOKEN", "must never enter n8n",
                       "not supplied by this overlay", "outbound network", "forked-parser deadline", "do not enable",
                       "state + Qdrant + keys", "WAL", "backup API", "Tombstones", "older backup can resurrect",
                       "old active version", "nontombstoned hash", "not pages", "not empty success"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, guide)

    def test_targeted_rollout_does_not_recommend_broad_bootstrap(self):
        guide = self.text("docs/document-library.md")
        for phrase in ("Do not force", "only those three definitions", "never --all", "same authorized",
                       "unrelated workflows", "Rollback", "policy still false", "not silently"):
            self.assertIn(phrase, guide)
        exports = ("agents/n8n/workflows/govchat-document-library.json", "agents/n8n/workflows/govchat-document-library-ingestion.json",
                   "agents/n8n/workflows/algemeen/orchestrator-litellm.json")
        for path in exports:
            content = json.loads(self.text(path))
            for workflow in content if isinstance(content, list) else [content]:
                self.assertIn(workflow["id"], guide)

    def test_user_guide_does_not_invent_pages_or_download_rights(self):
        guide = " ".join(self.text("docs/document-library-user-guide.md").split())
        for phrase in ("alle ingelogde gebruikers", "geen paginanummers", "krijgt nooit het originele bestand",
                       "oude actieve versie", "verwijdermarkering", "zonder dat de beheerpagina open staat",
                       "niet stilzwijgend bijgewerkt"):
            self.assertIn(phrase, guide)
        for extension in ("PDF", "UTF-8 TXT", "DOCX", "PPTX", "XLSX", "ODT"):
            self.assertIn(extension, guide)

    def test_actual_ingestion_is_scheduled_and_content_free_with_local_cleanup_only(self):
        workflow = json.loads(self.text("agents/n8n/workflows/govchat-document-library-ingestion.json"))[0]
        self.assertEqual(workflow["id"], "govchat-document-library-ingestion")
        self.assertTrue(any(node["type"] == "n8n-nodes-base.scheduleTrigger" for node in workflow["nodes"]))
        self.assertEqual(workflow["settings"]["saveDataSuccessExecution"], "all")
        self.assertEqual(workflow["settings"]["saveDataErrorExecution"], "all")
        code = next(node["parameters"]["jsCode"] for node in workflow["nodes"] if node["id"] == "ingest")
        self.assertIn("API_PROXY_TOKEN", code)
        self.assertNotRegex(code, r"DOCUMENT_LIBRARY_(ADMIN|TOOL|LITELLM|QDRANT)_TOKEN|\$fromAI")
        main = self.text("services/document-library/document_library/__main__.py")
        self.assertNotIn("worker.run_once()", main)
        self.assertIn("worker.cleanup_once()", main)

    def test_summary_and_operational_failure_limitations_are_documented_honestly(self):
        guide = self.text("docs/document-library.md")
        for phrase in ("DOCUMENT_LIBRARY_SUMMARY_MODEL", "JSON-object", "summary_truncated", "null summary",
                       "no extractive/fake fallback", "Lost", "retention"):
            self.assertIn(phrase.lower(), guide.lower())
        self.assertIn("LLM", self.text("docs/document-library-user-guide.md"))


def run_related_configuration_regressions():
    """Run existing config/security assertions without editing their source.

    Legacy helpers use .env.example directly and omit Windows plugin discovery
    paths. Redirect every Compose invocation to a synthetic temp file, retaining
    only each test's explicitly supplied settings. Runtime/container test classes
    are deliberately excluded. Refuse any Docker operation except Compose config.
    """
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(ROOT / "tests"))
    original = subprocess.run
    with tempfile.TemporaryDirectory(prefix="govchat-related-config-") as directory:
        env_file = Path(directory) / "synthetic.env"
        write_synthetic_env(env_file, synthetic_settings())

        def guarded_run(args, **kwargs):
            if args[0] == "sh" and not shutil.which("sh"):
                raise unittest.SkipTest("POSIX shell unavailable on this Windows host")
            if Path(str(args[0])).stem.lower() == "docker":
                if args[1] != "compose" or "config" not in args or "--env-file" not in args:
                    raise AssertionError("Only Compose config with an explicit synthetic env is permitted")
                args = list(args)
                args[args.index("--env-file") + 1] = str(env_file)
                env = {key: os.environ[key] for key in SYSTEM_ENV if key in os.environ}
                env.update(kwargs.get("env") or {})  # Existing helpers supply only test settings.
                kwargs["env"] = env
            result = original(args, **kwargs)
            if Path(str(args[0])).stem.lower() == "docker" and result.returncode == 0 and "--format" in args:
                # Existing POSIX-path assertions should inspect the same host paths
                # on Windows, not fail solely on Compose's separator convention.
                data = json.loads(result.stdout)

                def normalize(value):
                    if isinstance(value, dict):
                        for key, item in value.items():
                            if key in ("context", "source") and isinstance(item, str):
                                value[key] = item.replace("\\", "/")
                            else:
                                normalize(item)
                    elif isinstance(value, list):
                        for item in value:
                            normalize(item)

                normalize(data)
                result.stdout = json.dumps(data)
            return result

        names = ("test_deployment_configuration.ComposeConfigurationTests",
                 "test_deployment_configuration.PublicationSafetyTests",
                 "test_internal_deployment_configuration.InternalDeploymentConfigurationTests",
                 "test_security_hardening.SecurityHardeningTests")
        with patch.object(subprocess, "run", guarded_run):
            suite = unittest.defaultTestLoader.loadTestsFromNames(names)
            result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    if sys.argv[1:] == ["--related"]:
        raise SystemExit(run_related_configuration_regressions())
    unittest.main()

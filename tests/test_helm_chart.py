"""De Helm-chart (charts/govchat-nl) klopt met docker-compose.yml en is veilig ingesteld.

Draait `helm template` met verschillende waarden en controleert de uitkomst. Zonder
helm worden de rendertests overgeslagen; in de workflow Helm-chart is helm er altijd
(GOVCHAT_HELM_REQUIRED=1), en dan faalt de test als helm ontbreekt.
Zie docs/kubernetes.md.
"""

import importlib.util
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
CHART = ROOT / "charts" / "govchat-nl"
CI_VALUES = CHART / "ci" / "ci-values.yaml"
HELM = shutil.which("helm")

spec = importlib.util.spec_from_file_location("helm_chart", ROOT / "scripts" / "helm-chart.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)

secrets_spec = importlib.util.spec_from_file_location("kubernetes_geheimen", ROOT / "scripts" / "kubernetes-geheimen.py")
kubernetes_geheimen = importlib.util.module_from_spec(secrets_spec)
secrets_spec.loader.exec_module(kubernetes_geheimen)

pins_spec = importlib.util.spec_from_file_location("image_pins", ROOT / "tests" / "test_image_pins.py")
image_pins = importlib.util.module_from_spec(pins_spec)
pins_spec.loader.exec_module(image_pins)

COMPOSE = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
# Kubernetes-naam van de workload -> service in docker-compose.yml.
WORKLOADS = {name: name for name in generator.COMPONENTS.values()}
WORKLOADS["n8n-bootstrap"] = WORKLOADS.pop("n8n-bootstrap")


def helm_template(*extra, values=(CI_VALUES,), check=True):
    args = [HELM, "template", "t", str(CHART), "--namespace", "govchat"]
    for path in values:
        args += ["-f", str(path)]
    args += list(extra)
    result = subprocess.run(args, capture_output=True, text=True)
    if check and result.returncode:
        raise AssertionError(result.stderr)
    return result


def documents(text):
    return [doc for doc in yaml.safe_load_all(text) if doc]


def compose_env(service):
    env = COMPOSE["services"][service].get("environment") or {}
    if isinstance(env, list):
        env = dict(item.split("=", 1) for item in env)
    return env


def pod_spec(doc):
    if doc["kind"] == "Pod":
        return doc["spec"]
    return doc["spec"]["template"]["spec"]


class GeneratorTest(unittest.TestCase):
    def test_chart_is_in_sync_with_compose(self):
        template, dockerfile, _ = generator.generate()
        self.assertEqual(generator.TEMPLATE.read_text(encoding="utf-8"), template,
                         "Draai python3 scripts/helm-chart.py")
        self.assertEqual(generator.DOCKERFILE.read_text(encoding="utf-8"), dockerfile,
                         "Draai python3 scripts/helm-chart.py")

    def test_interpolation_parser(self):
        parts = generator.parse("${A:-${B:-x}} en ${C-}")
        self.assertEqual(parts[0].name, "A")
        self.assertEqual(parts[0].default[0].name, "B")
        self.assertEqual(parts[0].default[0].default, ["x"])
        self.assertEqual(parts[1], " en ")
        self.assertEqual((parts[2].name, parts[2].op, parts[2].default), ("C", "-", []))
        self.assertEqual(generator.split_volume("${X:-./a.yaml}:/app/a.yaml:ro"), ["${X:-./a.yaml}", "/app/a.yaml", "ro"])

    def test_secret_classification(self):
        for name in ("JWT_SECRET", "CREDS_IV", "MONGO_ROOT_USER", "LITELLM_API_KEY", "N8N_WEBHOOK_TOKEN",
                     "MCP_HUB_CREDENTIAL_PROFILES_JSON", "GOVCHAT_ADMIN_PASSWORD"):
            self.assertTrue(generator.is_secret(name), name)
        for name in ("OBV_STATS_SOURCE_KEY", "N8N_RUNNERS_GRANT_TOKEN_TTL", "OPENID_CLIENT_ID", "PUBLIC_BASE_URL"):
            self.assertFalse(generator.is_secret(name), name)

    def test_every_bundled_file_exists_and_is_copied(self):
        _, dockerfile, paths = generator.generate()
        for path in paths:
            self.assertTrue((ROOT / path).exists(), path)
            self.assertIn(f" {path} /bestanden/{path}", dockerfile)


class SecretFileTest(unittest.TestCase):
    def test_takes_over_compose_secrets_and_makes_missing_required_ones(self):
        values, made, missing = kubernetes_geheimen.build({"JWT_SECRET": "uit-env", "APP_TITLE": "geen geheim"})
        self.assertEqual(values["JWT_SECRET"], "uit-env")
        self.assertNotIn("APP_TITLE", values)
        self.assertEqual(values["MONGO_ROOT_USER"], "librechat")
        self.assertEqual(values["LITELLM_API_KEY"], values["LITELLM_MASTER_KEY"])
        for key in generator.REQUIRED_SECRETS:
            self.assertTrue(values[key], key)
        self.assertIn("OPENID_CLIENT_SECRET", missing)
        self.assertNotIn("JWT_SECRET", made)

    def test_test_install_keeps_litellm_keys_valid(self):
        # Bij --alles krijgen LiteLLM-sleutels geen verzonnen waarde: die kent LiteLLM niet.
        values, _, _ = kubernetes_geheimen.build({}, everything=True)
        self.assertTrue(values["LITELLM_MASTER_KEY"].startswith("sk-"))
        self.assertEqual(values["LITELLM_API_KEY"], values["LITELLM_MASTER_KEY"])
        for key in values:
            if kubernetes_geheimen.LITELLM_KEY.search(key) and key != "LITELLM_API_KEY":
                with self.subTest(key=key):
                    self.assertEqual(values[key], "")
        self.assertTrue(values["N8N_WEBHOOK_TOKEN"])

    def test_refuses_a_litellm_master_key_without_prefix(self):
        with tempfile.TemporaryDirectory() as folder:
            env = pathlib.Path(folder) / ".env"
            env.write_text("LITELLM_MASTER_KEY=zonder-voorvoegsel\n", encoding="utf-8")
            target = pathlib.Path(folder) / "geheimen.env"
            self.assertEqual(kubernetes_geheimen.main([str(target), "--van", str(env)]), 1)
            self.assertFalse(target.exists())

    def test_refuses_passwords_that_break_a_connection_url(self):
        with tempfile.TemporaryDirectory() as folder:
            env = pathlib.Path(folder) / ".env"
            env.write_text("MONGO_ROOT_PASS='ab@cd'\n", encoding="utf-8")
            target = pathlib.Path(folder) / "geheimen.env"
            self.assertEqual(kubernetes_geheimen.main([str(target), "--van", str(env)]), 1)
            self.assertFalse(target.exists())
            env.write_text("MONGO_ROOT_PASS='abcd'\n", encoding="utf-8")
            self.assertEqual(kubernetes_geheimen.main([str(target), "--van", str(env)]), 0)
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            self.assertIn("MONGO_ROOT_PASS=abcd\n", target.read_text(encoding="utf-8"))


@unittest.skipUnless(HELM or os.environ.get("GOVCHAT_HELM_REQUIRED") == "1", "helm ontbreekt")
class RenderTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not HELM:
            raise AssertionError("helm ontbreekt, maar GOVCHAT_HELM_REQUIRED=1")
        cls.docs = documents(helm_template().stdout)
        cls.by_name = {(d["kind"], d["metadata"]["name"]): d for d in cls.docs}
        cls.workloads = {re.sub(r"^(n8n-bootstrap)-1-[0-9a-f]{8}$", r"\1", d["metadata"]["name"]): d
                         for d in cls.docs if d["kind"] in ("Deployment", "StatefulSet", "Job")}

    def container(self, workload):
        spec = pod_spec(self.workloads[workload])
        for container in spec.get("initContainers", []) + spec["containers"]:
            if container["name"] == workload:
                return container
        return spec["containers"][0]

    def test_every_core_service_is_present(self):
        self.assertEqual(set(self.workloads), set(WORKLOADS))

    def test_services_keep_the_compose_names(self):
        services = {d["metadata"]["name"] for d in self.docs if d["kind"] == "Service"}
        self.assertEqual(services, {
            "librechat", "librechat-proxy", "mongodb", "redis", "meilisearch", "litellm-postgres", "litellm",
            "n8n-postgres", "n8n", "n8n-openai-bridge", "govchat-overlay-admin"})

    def test_every_compose_variable_reaches_the_container(self):
        for workload, service in WORKLOADS.items():
            with self.subTest(workload=workload):
                names = {e["name"] for e in self.container(workload).get("env", [])}
                missing = set(compose_env(service)) - names
                self.assertFalse(missing, f"{workload} mist {sorted(missing)}")

    def test_secrets_only_come_from_the_secret(self):
        secret_keys = set(generator.REQUIRED_SECRETS)
        for workload, service in WORKLOADS.items():
            env = {e["name"]: e for e in self.container(workload).get("env", [])}
            for name, value in compose_env(service).items():
                if generator.secret_vars(generator.parse(str(value or ""))):
                    with self.subTest(workload=workload, env=name):
                        entry = env[name]
                        self.assertTrue("valueFrom" in entry or "$(GOVCHAT_GEHEIM_" in entry.get("value", ""),
                                        "geheim als letterlijke waarde")
        for workload, doc in self.workloads.items():
            spec = pod_spec(doc)
            for container in spec.get("initContainers", []) + spec["containers"]:
                for entry in container.get("env", []):
                    with self.subTest(workload=workload, env=entry["name"]):
                        ref = entry.get("valueFrom", {}).get("secretKeyRef")
                        if ref:
                            self.assertEqual(ref["name"], "govchat-geheimen")
                            self.assertEqual(ref["optional"], ref["key"] not in secret_keys)
                        value = entry.get("value", "")
                        for var in re.findall(r"\$\(([A-Z0-9_]+)\)", value):
                            earlier = [e["name"] for e in container.get("env", [])]
                            self.assertIn(var, earlier[:earlier.index(entry["name"])])
        self.assertNotIn("Secret", {d["kind"] for d in self.docs})

    def test_mongo_uri_uses_secret_references(self):
        env = {e["name"]: e for e in self.container("librechat")["env"]}
        self.assertEqual(env["MONGO_URI"]["value"],
                         "mongodb://$(GOVCHAT_GEHEIM_MONGO_ROOT_USER):$(GOVCHAT_GEHEIM_MONGO_ROOT_PASS)"
                         "@mongodb:27017/LibreChat?authSource=admin")

    def test_containers_are_hardened(self):
        for workload, doc in self.workloads.items():
            spec = pod_spec(doc)
            self.assertFalse(spec.get("automountServiceAccountToken", True), workload)
            self.assertEqual(spec["securityContext"]["seccompProfile"], {"type": "RuntimeDefault"}, workload)
            for container in spec.get("initContainers", []) + spec["containers"]:
                with self.subTest(workload=workload, container=container["name"]):
                    context = container["securityContext"]
                    self.assertIs(context["allowPrivilegeEscalation"], False)
                    self.assertIn("resources", container)

    def test_proxy_is_read_only_and_uses_cluster_dns(self):
        proxy = self.container("librechat-proxy")
        self.assertTrue(proxy["securityContext"]["readOnlyRootFilesystem"])
        self.assertEqual(proxy["securityContext"]["capabilities"], {"drop": ["ALL"], "add": ["CHOWN", "SETUID", "SETGID"]})
        env = {e["name"]: e.get("value") for e in proxy["env"]}
        self.assertEqual(env["GOVCHAT_PROXY_RESOLVER"], "auto")
        self.assertEqual(env["GOVCHAT_LIBRECHAT_UPSTREAM"], "librechat.govchat.svc.cluster.local:3080")
        self.assertEqual(env["GOVCHAT_ADMIN_UPSTREAM"], "govchat-overlay-admin.govchat.svc.cluster.local:3002")
        mounts = {m["mountPath"] for m in proxy["volumeMounts"]}
        for path in COMPOSE["services"]["librechat-proxy"]["tmpfs"]:
            self.assertIn(path, mounts)

    def test_every_mount_has_a_volume_and_bundled_paths_exist(self):
        _, _, bundled = generator.generate()
        for workload, doc in self.workloads.items():
            spec = pod_spec(doc)
            volumes = {v["name"] for v in spec.get("volumes", [])}
            volumes |= {t["metadata"]["name"] for t in doc["spec"].get("volumeClaimTemplates", [])}
            for container in spec.get("initContainers", []) + spec["containers"]:
                for mount in container.get("volumeMounts", []):
                    with self.subTest(workload=workload, mount=mount["mountPath"]):
                        self.assertIn(mount["name"], volumes)
                        if mount["name"] == "bestanden" and "subPath" in mount:
                            self.assertTrue(any(mount["subPath"] == p or mount["subPath"].startswith(p + "/") for p in bundled))
                            self.assertTrue(mount.get("readOnly"))

    def test_shared_volume_directories_are_prepared(self):
        # Elke map die een onderdeel van het gedeelde volume gebruikt, maakt de init-container
        # "rechten" vooraf aan, zoals librechat-permissions bij Compose.
        spec = pod_spec(self.workloads["librechat"])
        script = [c for c in spec["initContainers"] if c["name"] == "rechten"][0]["command"][2]
        made = re.search(r"mkdir -p ([^\n]+)", script).group(1).split()
        for workload, doc in self.workloads.items():
            for container in pod_spec(doc).get("initContainers", []) + pod_spec(doc)["containers"]:
                for mount in container.get("volumeMounts", []):
                    if mount["name"] != "gedeeld" or "subPath" not in mount:
                        continue
                    with self.subTest(workload=workload, subPath=mount["subPath"]):
                        self.assertTrue(any(m == mount["subPath"] or m.startswith(mount["subPath"] + "/")
                                            for m in made), f"{mount['subPath']} niet aangemaakt")

    def test_mounts_match_compose(self):
        for workload, service in WORKLOADS.items():
            with self.subTest(workload=workload):
                targets = {m["mountPath"] for m in self.container(workload).get("volumeMounts", [])}
                for volume in COMPOSE["services"][service].get("volumes", []):
                    self.assertIn(generator.split_volume(volume)[1], targets)

    def test_services_select_pods_and_named_ports(self):
        for doc in self.docs:
            if doc["kind"] != "Service":
                continue
            with self.subTest(service=doc["metadata"]["name"]):
                target = self.workloads[doc["metadata"]["name"]]
                labels = target["spec"]["template"]["metadata"]["labels"]
                for key, value in doc["spec"]["selector"].items():
                    self.assertEqual(labels.get(key), value)
                ports = {p["name"] for p in self.container(doc["metadata"]["name"]).get("ports", [])}
                for port in doc["spec"]["ports"]:
                    self.assertIn(port["targetPort"], ports)

    def test_images_match_compose_and_are_pinned(self):
        for workload, service in WORKLOADS.items():
            with self.subTest(workload=workload):
                image = self.container(workload)["image"]
                self.assertIsNone(image_pins.problem(image), image)
                if workload in ("govchat-overlay-admin", "n8n-log-pruner", "n8n-openai-bridge"):
                    continue
                expected = image_pins.defaults(COMPOSE["services"][service]["image"])
                self.assertEqual(image, expected)

    def test_bootstrap_waits_for_n8n_and_reruns_per_revision(self):
        job = self.workloads["n8n-bootstrap"]
        names = [c["name"] for c in pod_spec(job)["initContainers"]]
        self.assertEqual(names[-2:], ["wacht-op-n8n", "n8n-bootstrap"])
        self.assertEqual(self.container("n8n-bootstrap")["command"], ["node", "/bootstrap/bootstrap.js"])

    def test_bootstrap_restarts_n8n_with_minimal_rights(self):
        # n8n activeert gepubliceerde workflows (en webhooks) pas na een herstart.
        spec = pod_spec(self.workloads["n8n-bootstrap"])
        self.assertEqual([c["name"] for c in spec["containers"]], ["herstart-n8n"])
        self.assertEqual(spec["serviceAccountName"], "n8n-bootstrap")
        self.assertFalse(spec["automountServiceAccountToken"])
        with_token = [c["name"] for c in spec["initContainers"] + spec["containers"]
                      if any(m["name"] == "api-toegang" for m in c.get("volumeMounts", []))]
        self.assertEqual(with_token, ["herstart-n8n"])
        role = self.by_name[("Role", "n8n-bootstrap")]
        self.assertEqual(role["rules"], [{"apiGroups": ["apps"], "resources": ["deployments"],
                                          "resourceNames": ["n8n"], "verbs": ["get", "patch"]}])
        binding = self.by_name[("RoleBinding", "n8n-bootstrap")]
        self.assertEqual(binding["subjects"][0]["name"], "n8n-bootstrap")
        self.assertFalse(self.by_name[("ServiceAccount", "n8n-bootstrap")]["automountServiceAccountToken"])

        docs = documents(helm_template("--set", "n8nBootstrap.herstartN8n.enabled=false").stdout)
        job = [d for d in docs if d["kind"] == "Job"][0]
        self.assertEqual([c["name"] for c in pod_spec(job)["containers"]], ["n8n-bootstrap"])
        self.assertNotIn("serviceAccountName", pod_spec(job))
        self.assertFalse({"ServiceAccount", "Role", "RoleBinding"} & {d["kind"] for d in docs})

    def test_bootstrap_name_follows_its_content(self):
        def name(*extra):
            docs = documents(helm_template(*extra).stdout)
            return [d["metadata"]["name"] for d in docs if d["kind"] == "Job"][0]
        self.assertEqual(name(), name())
        self.assertNotEqual(name(), name("--set", "env.N8N_DISABLED_WORKFLOWS=x.json"))
        self.assertTrue(name().startswith("n8n-bootstrap-1-"))

    def test_ingress_points_at_the_proxy(self):
        ingress = self.by_name[("Ingress", "govchat-nl")]
        backend = ingress["spec"]["rules"][0]["http"]["paths"][0]["backend"]["service"]
        self.assertEqual(backend, {"name": "librechat-proxy", "port": {"name": "http"}})
        env = {e["name"]: e.get("value") for e in self.container("librechat")["env"]}
        self.assertEqual(env["PUBLIC_BASE_URL"], "https://govchat.example.test")

    def test_custom_file_is_delivered(self):
        config = self.by_name[("ConfigMap", "govchat-eigen-bestanden")]
        self.assertEqual(config["data"], {"nginx__trusted-proxies.conf": "set_real_ip_from 10.0.0.0/8;\n"})


@unittest.skipUnless(HELM or os.environ.get("GOVCHAT_HELM_REQUIRED") == "1", "helm ontbreekt")
class ValuesTest(unittest.TestCase):
    def render_with(self, values, check=True):
        with tempfile.NamedTemporaryFile("w", suffix=".yaml", delete=False) as handle:
            yaml.safe_dump(values, handle)
        self.addCleanup(os.unlink, handle.name)
        return helm_template(values=(CI_VALUES, handle.name), check=check)

    def env_of(self, rendered, workload):
        for doc in documents(rendered.stdout):
            if doc["kind"] in ("Deployment", "StatefulSet") and doc["metadata"]["name"] == workload:
                return {e["name"]: e for e in pod_spec(doc)["containers"][0]["env"]}
        raise AssertionError(workload)

    def assertFails(self, values, message):
        result = self.render_with(values, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(message, result.stderr)

    def test_compose_defaults_and_overrides(self):
        env = self.env_of(self.render_with({"env": {"APP_TITLE": "Testchat", "N8N_DOCUMENT_MAX_BYTES": 20971520,
                                                    "GOVCHAT_MINIMAL_UI": True}}), "librechat")
        self.assertEqual(env["APP_TITLE"]["value"], "Testchat")
        self.assertEqual(env["CUSTOM_FOOTER"]["value"], "Testchat kan fouten maken. Controleer belangrijke informatie.")
        self.assertEqual(env["GOVCHAT_MINIMAL_UI"]["value"], "true")
        self.assertEqual(env["TEMP_CHAT_RETENTION_HOURS"]["value"], "720")
        n8n = self.env_of(self.render_with({"env": {"N8N_DOCUMENT_MAX_BYTES": 20971520}}), "n8n")
        self.assertEqual(n8n["N8N_DOCUMENT_MAX_BYTES"]["value"], "20971520")
        self.assertEqual(n8n["LITELLM_URL"]["value"], "http://litellm:4000")

    def test_empty_value_versus_unset(self):
        # ${CUSTOM_FOOTER-...}: een lege waarde betekent bewust geen voettekst.
        env = self.env_of(self.render_with({"env": {"CUSTOM_FOOTER": ""}}), "librechat")
        self.assertEqual(env["CUSTOM_FOOTER"]["value"], "")
        # ${N8N_ORCHESTRATOR_MODEL_TERRA:-govchat-terra}: leeg valt terug op de standaard.
        env = self.env_of(self.render_with({"env": {"N8N_ORCHESTRATOR_MODEL_TERRA": ""}}), "n8n")
        self.assertEqual(env["N8N_ORCHESTRATOR_MODEL_TERRA"]["value"], "govchat-terra")

    def test_secret_fallback_keys(self):
        env = self.env_of(self.render_with({}), "n8n")
        self.assertEqual(env["API_PROXY_TOKEN"]["valueFrom"]["secretKeyRef"]["key"], "CRAWLER_INTERNAL_TOKEN")
        env = self.env_of(self.render_with({"secret": {"optionalKeys": ["API_PROXY_TOKEN"]}}), "n8n")
        self.assertEqual(env["API_PROXY_TOKEN"]["valueFrom"]["secretKeyRef"]["key"], "API_PROXY_TOKEN")

    def test_digests_win_over_tag(self):
        digest = "sha256:" + "a" * 64
        rendered = self.render_with({"govchatImages": {"digests": {"admin": digest}}})
        images = {c["image"] for d in documents(rendered.stdout) if d["kind"] == "Deployment"
                  for c in pod_spec(d)["containers"]}
        self.assertIn(f"ghcr.io/govchat-nl/govchat-nl-admin@{digest}", images)

    def test_mistakes_are_refused_with_a_clear_message(self):
        self.assertFails({"env": {"JWT_SECRET": "geheim"}}, "env.JWT_SECRET is een geheim")
        self.assertFails({"env": {"app_title": "x"}}, "in hoofdletters")
        self.assertFails({"govchatImages": {"tag": ""}}, "Geef het image bestanden op")
        self.assertFails({"govchatImages": {"tag": "latest"}}, "bewegend label")
        self.assertFails({"govchatImages": {"digests": {"admin": "sha256:kort"}}}, "sha256:<64 tekens>")
        self.assertFails({"bridge": {"image": ""}}, "Zet bridge.image")
        self.assertFails({"files": {"geheim/onbekend.txt": "x"}}, "dat bestand gebruikt de chart niet")
        self.assertFails({"files": {"agents/../.env": "x"}}, "mag geen")
        self.assertFails({"ingress": {"host": ""}}, "ingress.host is verplicht")
        self.assertFails({"ingress": {"enabled": False}, "env": {"PUBLIC_BASE_URL": "govchat"}}, "env.PUBLIC_BASE_URL moet")
        self.assertFails({"env": {"PUBLIC_BASE_URL": "https://ander.example.test"}}, "hoort bij ingress.host")
        self.assertFails({"secret": {"optionalKeys": ["ONBEKEND_TOKEN"]}}, "geen sleutel die de chart")

    def test_values_schema_rejects_wrong_types(self):
        self.assertFails({"env": {"APP_TITLE": {"genest": 1}}}, "/env/APP_TITLE")
        self.assertFails({"librechat": {"replicas": "twee"}}, "/librechat/replicas")
        self.assertFails({"librechat": {"replica": 2}}, "replica")
        self.assertFails({"ingres": {"enabled": True}}, "ingres")


if __name__ == "__main__":
    unittest.main()

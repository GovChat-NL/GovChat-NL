import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class SecurityHardeningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nginx = (ROOT / "nginx/librechat-overlay.conf").read_text(encoding="utf-8")
        cls.compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        cls.admin = (ROOT / "services/admin-overlay/admin/server.js").read_text(encoding="utf-8")
        workflow_doc = json.loads(
            (ROOT / "agents/n8n/workflows/algemeen/image-generator-litellm.json").read_text(encoding="utf-8")
        )
        cls.workflow = workflow_doc[0] if isinstance(workflow_doc, list) else workflow_doc
        cls.workflow_nodes = {node["name"]: node for node in cls.workflow["nodes"]}

    def test_image_delivery_is_owner_authorized_and_legacy_paths_are_denied(self):
        self.assertIn("auth_request /_internal/image-auth", self.nginx)
        self.assertIn("location /images/ {\n    return 404;", self.nginx)
        self.assertIn('req.get("x-image-owner")', self.admin)
        self.assertIn("user.id !== owner", self.admin)
        self.assertNotIn("$http_referer", self.nginx)

    def test_image_jobs_require_verified_user_and_owner_scoped_polling(self):
        self.assertNotIn("IMAGE_JOBS_TOKEN", self.admin)
        self.assertIn("resolveUserFromVerifiedRefreshToken(req)", self.admin)
        self.assertIn("job.user_id !== req.librechatUser.id", self.admin)
        self.assertIn("activeUserJobs >= 2", self.admin)
        self.assertIn("req.get(\"origin\")", self.admin)

    def test_admin_upstream_receives_host_with_port(self):
        # Same-origin checks in GovChat Admin compare the Origin (with port) to Host.
        blocks = re.findall(r"\n  location [^\n]*\{\n(.*?)\n  \}", self.nginx, re.S)
        admin_blocks = [block for block in blocks if "$govchat_admin_upstream" in block and "proxy_set_header Host" in block]
        self.assertGreaterEqual(len(admin_blocks), 5)
        for block in admin_blocks:
            self.assertIn("proxy_set_header Host $http_host;", block)
            self.assertNotIn("proxy_set_header Host $host;", block)

    def test_workflow_authenticates_and_writes_only_to_user_directory(self):
        prepare = self.workflow_nodes["Prepare Image Request"]["parameters"]["jsCode"]
        response = self.workflow_nodes["Build Image Response"]["parameters"]["jsCode"]
        self.assertIn("crypto.timingSafeEqual", prepare)
        self.assertIn("Authenticated user context is missing", prepare)
        self.assertIn("events.length >= 6", prepare)
        self.assertIn("createHash('sha256').update(ownerId)", prepare)
        self.assertIn("path.resolve(root, userId)", response)
        self.assertIn("image.subarray(0, 8).equals", response)
        self.assertIn("image[0] === 0xff", response)
        self.assertIn("/images/' + encodeURIComponent(userId) + '/'", response)
        self.assertIn("ownsLock = true", prepare)
        self.assertIn("if (ownsLock)", prepare)

    def test_no_n8n_path_is_public(self):
        self.assertIn("location ^~ /n8n/ {\n    return 404;", self.nginx)
        self.assertEqual(self.nginx.count("/n8n/"), 1)
        self.assertNotRegex(self.nginx, r"proxy_pass\s+http://n8n")
        self.assertNotIn("webhook_per_ip", self.nginx)

    def test_n8n_editor_is_not_host_published_and_admin_is_loopback_only(self):
        n8n_match = re.search(r"(?ms)^  n8n:\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)", self.compose)
        self.assertIsNotNone(n8n_match)
        self.assertNotRegex(n8n_match.group(1), r"(?m)^    ports:")
        admin_match = re.search(r"(?ms)^  govchat-overlay-admin:\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|\Z)", self.compose)
        self.assertIsNotNone(admin_match)
        self.assertIn('"127.0.0.1:${GOVCHAT_OVERLAY_ADMIN_PORT:-3002}:3002"', admin_match.group(1))
        self.assertIn('"127.0.0.1:${LITELLM_PORT:-4000}:4000"', self.compose)
        self.assertIn('"127.0.0.1:${ADMIN_PANEL_PORT:-3100}:3000"', self.compose)


    def test_config_api_is_internal_and_cors_is_opt_in(self):
        # n8n calls /api/config on the Docker network; browsers read /govchat-overlay/.
        self.assertIn("location ^~ /govchat-api/config/ { return 404; }", self.nginx)
        self.assertNotIn("normalize-image", self.nginx)
        server = (ROOT / "services/admin-overlay/admin/server.js").read_text(encoding="utf-8")
        self.assertIn('const CORS_ORIGIN = String(process.env.CORS_ORIGIN || "").trim();', server)
        self.assertNotIn('app.use("/api/beleidskompas-feedback"', server)
        self.assertIn('app.post("/api/beleidskompas-feedback", requireBeleidskompasFeedbackUser,', server)
        env_example = (ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertIn("GOVCHAT_OVERLAY_CORS_ORIGIN=''", env_example)

    def test_closed_routes_stay_closed_in_another_letter_case(self):
        # nginx kiest een location op de exacte schrijfwijze; Express deed dat niet.
        # Beide lagen sluiten nu een afgesloten route in een andere schrijfwijze af.
        self.assertIn('app.set("case sensitive routing", true);', self.admin)
        guard = re.search(r'location \^~ /govchat-api/ \{\n(?:\s*#[^\n]*\n)*\s*rewrite "\(\?i\)([^"]+)" /_internal/closed last;', self.nginx)
        self.assertIsNotNone(guard, "de algemene /govchat-api/-route mist de controle op schrijfwijze")
        self.assertIn("location = /_internal/closed {\n    internal;\n    return 404;\n  }", self.nginx)
        pattern = re.compile(guard.group(1), re.I)
        closed = re.findall(r"location (?:\^~|=) (/govchat-api/\S+) \{ return 404; \}", self.nginx)
        self.assertGreaterEqual(len(closed), 10)
        for prefix in closed:
            exact = f"location = {prefix} " in self.nginx
            variants = [prefix.upper().replace("/GOVCHAT-API/", "/govchat-api/"), prefix.title().replace("/Govchat-Api/", "/govchat-api/")]
            if exact:
                variants.append(prefix + "/")
            else:
                variants.append(prefix.upper().replace("/GOVCHAT-API/", "/govchat-api/") + ("" if prefix.endswith("/") else "/") + "x")
            for variant in variants:
                self.assertRegex(variant, pattern, f"{prefix} is in een andere schrijfwijze niet afgesloten")
        for public in ("/govchat-api/office/files/abc", "/govchat-api/document-library/documents", "/govchat-api/manual/config",
                       "/govchat-api/apps/access", "/govchat-api/transcriptie/config", "/govchat-api/admin-x"):
            self.assertNotRegex(public, pattern)

    def test_function_tokens_never_fall_back_to_the_shared_webhook_token(self):
        fallback = re.compile(
            r":-\$\{N8N_WEBHOOK_TOKEN\}"
            r"|\|\|\s*\(?\s*(?:\$env|env|process\.env)\.N8N_WEBHOOK_TOKEN"
            r"|or\s+os\.environ\.get\(\s*[\"']N8N_WEBHOOK_TOKEN"
        )
        checked = 0
        for folder in ("agents", "scripts", "services", "n8n"):
            for path in (ROOT / folder).rglob("*"):
                if not path.is_file() or "node_modules" in path.parts or path.suffix not in {".js", ".cjs", ".json", ".py", ".html", ".sh"}:
                    continue
                if path.name.startswith("manual"):
                    continue
                checked += 1
                self.assertIsNone(fallback.search(path.read_text(encoding="utf-8", errors="replace")), str(path.relative_to(ROOT)))
        self.assertGreater(checked, 100)
        for name in ("docker-compose.yml", "docker-compose.document-library.yml"):
            self.assertIsNone(fallback.search((ROOT / name).read_text(encoding="utf-8")), name)

    def test_retired_beleidskompas_token_is_not_offered_as_a_setting(self):
        # Alleen de upgradenotities noemen hem nog, als vervallen.
        for name in (".env.example", "docker-compose.yml", "services/admin-overlay/admin/server.js"):
            self.assertNotIn("BELEIDSKOMPAS_N8N_WEBHOOK_TOKEN", (ROOT / name).read_text(encoding="utf-8"), name)

    def test_admin_panel_never_receives_the_shared_webhook_token(self):
        start = self.compose.index("\n  govchat-overlay-admin:\n")
        end = self.compose.index("\n  pgadmin:\n", start)
        shared = re.compile(r"(?<![A-Z_])N8N_WEBHOOK_TOKEN")
        self.assertIsNone(shared.search(self.compose[start:end]))
        # De door het beheerpaneel gegenereerde Beleidskompas-workflows lezen het token in n8n ($env), niet hier.
        self.assertIsNone(shared.search(self.admin.replace("$env.N8N_WEBHOOK_TOKEN", "")))

    def test_webhooks_called_by_the_admin_panel_check_their_own_token(self):
        def code(relative, node_name):
            document = json.loads((ROOT / "agents/n8n/workflows" / relative).read_text(encoding="utf-8"))
            workflow = document[0] if isinstance(document, list) else document
            return next(node for node in workflow["nodes"] if node["name"] == node_name)["parameters"]["jsCode"]

        expected = {
            ("algemeen/versimpelaar-litellm.json", "Authenticate Webhook"): "VERSIMPELAAR_WEBHOOK_TOKEN",
            ("algemeen/image-generator-litellm.json", "Prepare Image Request"): "IMAGE_JOBS_WEBHOOK_TOKEN",
            ("algemeen/govcrawler-run.json", "Prepare Crawler Run"): "CRAWLER_N8N_WEBHOOK_TOKEN",
        }
        for (relative, node_name), token in expected.items():
            source = code(relative, node_name)
            self.assertIn(f"$env.{token}", source, relative)
            self.assertIsNone(re.search(r"(?<![A-Z_])N8N_WEBHOOK_TOKEN", source), relative)
        runners = json.loads((ROOT / "n8n/task-runners.json").read_text(encoding="utf-8"))["task-runners"][0]["allowed-env"]
        for token in expected.values():
            self.assertIn(token, runners)
            self.assertEqual(self.compose.count(f"{token}: ${{{token}:-}}"), 2, token)


if __name__ == "__main__":
    unittest.main()

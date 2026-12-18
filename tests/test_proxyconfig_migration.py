"""migraties/20261218-proxyconfig-vernieuwen.sh maakt alleen een verouderde proxy opnieuw aan."""

import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migraties" / "20261218-proxyconfig-vernieuwen.sh"
RENDERER = ROOT / "scripts" / "render-proxy-config.sh"

# Stand-in for `docker compose`: state lives in files in $FAKE_STATE.
# running-<service> marks a running container; hash-<service> holds the
# fingerprint the proxy rendered; recreate writes the given fingerprint.
FAKE_COMPOSE = r"""#!/bin/sh
state="$FAKE_STATE"
echo "$*" >> "$state/calls"
case "$1" in
  ps) service="$5"; [ -f "$state/running-$service" ] && echo "id-$service"; exit 0 ;;
  exec) service="$3"; cat "$state/hash-$service" 2>/dev/null || exit 1; exit 0 ;;
  up) service="$5"; cat "$state/new-$service" > "$state/hash-$service"; exit 0 ;;
esac
exit 3
"""


def fingerprint(template):
    data = (ROOT / template).read_bytes() + RENDERER.read_bytes()
    return hashlib.sha256(data).hexdigest()


class ProxyConfigMigrationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = Path(self.tmp.name)
        compose = self.state / "compose"
        compose.write_text(FAKE_COMPOSE)
        compose.chmod(0o755)
        self.vars = {"PATH": "/usr/bin:/bin", "GOVCHAT_REPO_ROOT": str(ROOT),
                     "GOVCHAT_COMPOSE": str(compose), "FAKE_STATE": str(self.state)}

    def tearDown(self):
        self.tmp.cleanup()

    def run_migration(self, *args):
        return subprocess.run([str(MIGRATION), *args], env=self.vars, capture_output=True, text=True, timeout=60)

    def calls(self):
        path = self.state / "calls"
        return path.read_text() if path.exists() else ""

    def test_nothing_running_needs_nothing(self):
        self.assertEqual(self.run_migration("--check").returncode, 0)
        self.assertEqual(self.run_migration().returncode, 0)
        self.assertNotIn("up ", self.calls())

    def test_old_proxy_without_fingerprint_is_recreated_once(self):
        (self.state / "running-librechat-proxy").touch()
        (self.state / "new-librechat-proxy").write_text(fingerprint("nginx/librechat-overlay.conf") + "\n")
        self.assertEqual(self.run_migration("--check").returncode, 1)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("up -d --no-deps --force-recreate librechat-proxy", self.calls())
        self.assertEqual(self.run_migration("--check").returncode, 0)
        before = self.calls()
        self.assertEqual(self.run_migration().returncode, 0)
        self.assertNotIn("up ", self.calls()[len(before):])

    def test_current_proxy_is_left_alone_and_stale_management_proxy_is_recreated(self):
        (self.state / "running-librechat-proxy").touch()
        (self.state / "hash-librechat-proxy").write_text(fingerprint("nginx/librechat-overlay.conf") + "\n")
        (self.state / "running-management-proxy").touch()
        (self.state / "hash-management-proxy").write_text("0" * 64 + "\n")
        (self.state / "new-management-proxy").write_text(fingerprint("nginx/management-proxy.conf") + "\n")
        self.assertEqual(self.run_migration("--check").returncode, 1)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--force-recreate management-proxy", self.calls())
        self.assertNotIn("--force-recreate librechat-proxy", self.calls())

    def test_fails_when_recreated_proxy_still_reports_old_configuration(self):
        (self.state / "running-librechat-proxy").touch()
        (self.state / "new-librechat-proxy").write_text("oud\n")
        result = subprocess.run([str(MIGRATION)], env={**self.vars, "PATH": str(self.state) + ":/usr/bin:/bin"},
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 2)
        self.assertIn("nog niet met de nieuwe configuratie", result.stderr)

    def test_renderer_writes_fingerprint_of_template_and_itself(self):
        source = RENDERER.read_text()
        self.assertIn('cat "$template" "$0" | sha256sum', source)
        self.assertIn("/etc/nginx/conf.d/govchat-config.sha256", source)
        self.assertTrue(os.access(MIGRATION, os.X_OK))


if __name__ == "__main__":
    unittest.main()

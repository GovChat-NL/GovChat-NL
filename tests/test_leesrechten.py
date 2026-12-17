"""scripts/leesrechten.py and its migration make a strict-umask checkout readable."""

import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "migraties" / "20261216-leesrechten-repository.sh"


def mode(path):
    return stat.S_IMODE(os.lstat(path).st_mode)


class LeesrechtenTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name) / "repo"
        (self.root / "scripts").mkdir(parents=True)
        shutil.copy(ROOT / "scripts" / "leesrechten.py", self.root / "scripts" / "leesrechten.py")
        (self.root / "migraties").mkdir()
        shutil.copy(MIGRATION, self.root / "migraties" / MIGRATION.name)
        (self.root / "overlay" / "src").mkdir(parents=True)
        (self.root / "overlay" / "src" / "overlay.js").write_text("// leeg\n")
        (self.root / "run.sh").write_text("#!/bin/sh\n")
        (self.root / "run.sh").chmod(0o700)
        (self.root / ".env").write_text("GEHEIM=verzonnen\n")
        git = ["git", "-C", str(self.root), "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
        subprocess.run(git[:3] + ["init", "-q"], check=True)
        subprocess.run(git[:3] + ["add", "scripts", "migraties", "overlay", "run.sh"], check=True)
        # Wat een checkout met umask 077 oplevert: bestanden 600, mappen 700.
        for directory, dirs, files in os.walk(self.root):
            if ".git" in pathlib.Path(directory).parts:
                continue
            os.chmod(directory, 0o700)
            for name in files:
                path = pathlib.Path(directory) / name
                os.chmod(path, 0o700 if path.name.endswith((".sh", ".py")) else 0o600)
        (self.root / "run.sh").chmod(0o700)

    def run_migration(self, *args):
        env = {"PATH": os.environ["PATH"], "GOVCHAT_REPO_ROOT": str(self.root)}
        return subprocess.run([str(self.root / "migraties" / MIGRATION.name), *args], env=env,
                              capture_output=True, text=True)

    def test_check_reports_then_fix_makes_tracked_files_readable(self):
        self.assertEqual(self.run_migration("--check").returncode, 1)
        result = self.run_migration()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.run_migration("--check").returncode, 0)
        self.assertEqual(mode(self.root / "overlay" / "src" / "overlay.js"), 0o644)
        self.assertEqual(mode(self.root / "overlay" / "src"), 0o755)
        self.assertEqual(mode(self.root / "overlay"), 0o755)
        self.assertEqual(mode(self.root), 0o755)
        self.assertEqual(mode(self.root / "run.sh"), 0o755)

    def test_untracked_secrets_stay_private_and_backup_lists_old_modes(self):
        self.run_migration()
        self.assertEqual(mode(self.root / ".env"), 0o600)
        backups = list(self.root.glob(".leesrechten-voor.*.txt"))
        self.assertEqual(len(backups), 1)
        self.assertIn("600\toverlay/src/overlay.js", backups[0].read_text())

    def test_second_run_changes_nothing(self):
        self.run_migration()
        result = self.run_migration()
        self.assertEqual(result.returncode, 0)
        self.assertIn("Niets te doen", result.stdout)
        self.assertEqual(len(list(self.root.glob(".leesrechten-voor.*.txt"))), 1)

    def test_never_removes_permissions_or_follows_links(self):
        target = pathlib.Path(self.tmp.name) / "buiten.txt"
        target.write_text("x")
        target.chmod(0o600)
        os.symlink(target, self.root / "koppeling")
        subprocess.run(["git", "-C", str(self.root), "add", "koppeling"], check=True)
        (self.root / "overlay" / "src" / "overlay.js").chmod(0o666)
        self.run_migration()
        self.assertEqual(mode(target), 0o600)
        self.assertEqual(mode(self.root / "overlay" / "src" / "overlay.js"), 0o666)

    def test_gitignore_covers_backup(self):
        self.assertIn("/.leesrechten-voor.*", (ROOT / ".gitignore").read_text())


if __name__ == "__main__":
    unittest.main()

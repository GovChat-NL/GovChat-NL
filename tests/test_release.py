"""scripts/release.py: versieschema, wijzigingsoverzicht en releasecontrole."""

import importlib.util
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load():
    spec = importlib.util.spec_from_file_location("release", ROOT / "scripts" / "release.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


release = load()
ENV = {**os.environ, "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.invalid",
       "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.invalid"}


class Repo:
    def __init__(self, directory):
        self.path = pathlib.Path(directory)
        self.git("init", "-q", "-b", "dev")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.path, env=ENV, check=True, capture_output=True)

    def commit(self, subject, body=""):
        message = subject + ("\n\n" + body if body else "")
        self.git("commit", "-q", "--allow-empty", "-m", message)


class VersionTest(unittest.TestCase):
    def test_calendar_versions(self):
        for good in ["2027.1.0", "2027.12.3", "2027.4.0-dev", "2030.10.12"]:
            self.assertTrue(release.VERSION_RE.match(good), good)
        for bad in ["v2027.1.0", "2027.01.0", "2027.13.0", "2027.0.1", "2027.1", "2027.1.01", "27.1.0", "2027.1.0-rc1", "latest"]:
            self.assertIsNone(release.VERSION_RE.match(bad), bad)

    def test_dataset_tag_is_not_a_release(self):
        self.assertIsNone(release.TAG_RE.match("v2026.10.08"))
        self.assertTrue(release.TAG_RE.match("v2027.1.0"))

    def test_repository_files_pass_the_check(self):
        problems = release.check((ROOT / "VERSION").read_text(encoding="utf-8"),
                                 (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"))
        self.assertEqual(problems, [])


class ChangelogTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Repo(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_groups_commits_and_links_pull_requests(self):
        for subject in ["Initial commit", "feat(transcriptie): opname voortzetten (#12)", "fix: lege upload (#13)",
                        "perf(admin): sneller laden", "docs: handleiding bijgewerkt", "chore(deps): bump express",
                        "test: extra test", "Transcriptie: oude stijl zonder type (#9)"]:
            self.repo.commit(subject)
        self.repo.commit("feat(api)!: ander antwoordformaat")
        self.repo.commit("refactor: opbouw", "BREAKING CHANGE: oude route weg")
        text = release.build_unreleased(self.repo.path)
        self.assertIn("Alles tot nu toe", text)
        self.assertIn("### Let op bij bijwerken\n\n- opbouw\n- **api**: ander antwoordformaat\n", text)
        self.assertIn("- **transcriptie**: opname voortzetten ([#12](https://github.com/govchat-nl/govchat-nl/pull/12))", text)
        self.assertIn("### Opgelost\n\n- lege upload", text)
        self.assertIn("### Sneller\n\n- **admin**: sneller laden", text)
        self.assertIn("### Documentatie", text)
        self.assertIn("### Overig\n\n- Transcriptie: oude stijl zonder type ([#9]", text)
        self.assertIn("Daarnaast 2 interne wijzigingen", text)
        self.assertNotIn("Initial commit", text)
        self.assertNotIn("bump express", text)

    def write_version(self, version, subject):
        (self.repo.path / "VERSION").write_text(version + "\n")
        self.repo.git("add", "VERSION")
        self.repo.commit(subject)

    def test_only_commits_after_the_last_release_preparation(self):
        self.write_version("2027.1.0-dev", "chore: versiebestand")
        self.repo.commit("feat: oud")
        self.write_version("2027.1.0", "chore(release): 2027.1.0")
        self.repo.git("tag", "v2026.10.08")  # tags tellen niet mee
        self.write_version("2027.4.0-dev", "chore(release): volgende versie")
        self.repo.commit("fix: nieuw")
        text = release.build_unreleased(self.repo.path)
        self.assertIn("Sinds versie 2027.1.0.", text)
        self.assertIn("- nieuw", text)
        self.assertNotIn("- oud", text)
        self.assertEqual(release.last_release(self.repo.path)[0], "2027.1.0")

    def test_without_a_release_everything_counts(self):
        self.write_version("2027.1.0-dev", "chore: versiebestand")
        self.assertEqual(release.last_release(self.repo.path), (None, None))

    def test_prepare_turns_unreleased_into_a_version_and_keeps_history(self):
        self.repo.commit("feat: iets nieuws (#1)")
        old = release.HEADER + release.UNRELEASED + "\n\noud\n\n## [2027.1.0] - 2027-01-10\n\nEerder.\n"
        self.write_version("2027.1.0", "chore(release): 2027.1.0")
        self.repo.commit("fix: patch (#2)")
        text = release.prepare(old, "2027.1.1", "2027-01-20", cwd=self.repo.path)
        self.assertIn("## Nog niet uitgebracht\n\nNog geen wijzigingen sinds de vorige versie.\n\n## [2027.1.1] - 2027-01-20", text)
        self.assertIn("## [2027.1.0] - 2027-01-10\n\nEerder.", text)
        notes = release.release_section(text, "2027.1.1")
        self.assertIn("- patch ([#2]", notes)
        self.assertNotIn("iets nieuws", notes)
        self.assertIn(release.SUMMARY_PLACEHOLDER, notes)
        with self.assertRaises(release.ReleaseError):
            release.prepare(text, "2027.1.1", "2027-01-21", cwd=self.repo.path)
        with self.assertRaises(release.ReleaseError):
            release.prepare(text, "2027.4.0-dev", "2027-01-21", cwd=self.repo.path)

    def test_regenerate_replaces_only_the_unreleased_section(self):
        self.repo.commit("feat: nieuw")
        old = release.HEADER + release.UNRELEASED + "\n\nverouderd\n\n## [2027.1.0] - 2027-01-10\n\nMet de hand.\n"
        text = release.regenerate(old, cwd=self.repo.path)
        self.assertNotIn("verouderd", text)
        self.assertIn("- nieuw", text)
        self.assertTrue(text.endswith("## [2027.1.0] - 2027-01-10\n\nMet de hand.\n"))

    def test_regenerate_skips_lines_already_released(self):
        self.repo.commit("feat: nieuw")
        self.repo.commit("docs(changelog): volledige lijst voor 2027.1.0")
        self.repo.commit("fix(admin): al uitgebracht (#12)")
        self.repo.commit("fix(admin): al uitgebracht")
        old = (release.HEADER + release.UNRELEASED + "\n\nverouderd\n\n## [2027.1.0] - 2027-01-10\n\n"
               "### Opgelost\n\n- **admin**: al uitgebracht ([#12](https://example.invalid/pull/12))\n")
        text = release.regenerate(old, cwd=self.repo.path)
        unreleased = text.split("## [2027.1.0]")[0]
        self.assertIn("- nieuw", unreleased)
        self.assertNotIn("al uitgebracht", unreleased)
        self.assertNotIn("volledige lijst", unreleased)


class ReleaseCheckTest(unittest.TestCase):
    def changelog(self, summary="Deze versie brengt de Vertaler."):
        return (release.HEADER + release.UNRELEASED + "\n\nNog geen wijzigingen.\n\n"
                f"## [2027.1.0] - 2027-01-15\n\n{summary}\n\n### Nieuw\n\n- iets\n")

    def test_ready_release(self):
        self.assertEqual(release.check("2027.1.0\n", self.changelog(), release=True, tags=["v2026.10.08"]), [])

    def test_blocks_a_release_that_is_not_ready(self):
        self.assertIn("een release heeft geen -dev", " ".join(release.check("2027.1.0-dev", self.changelog(), release=True)))
        self.assertIn("geen sectie voor 2027.4.0", " ".join(release.check("2027.4.0", self.changelog(), release=True)))
        self.assertIn("samenvatting", " ".join(release.check("2027.1.0", self.changelog(release.SUMMARY_PLACEHOLDER), release=True)))
        self.assertIn("bestaat al", " ".join(release.check("2027.1.0", self.changelog(), release=True, tags=["v2027.1.0"])))

    def test_release_requires_reviewed_compliance_pack(self):
        reviewed = "# Compliance\n\nNagelopen voor versie: 2027.1.0\n"
        self.assertEqual(release.check("2027.1.0", self.changelog(), release=True, compliance=reviewed), [])
        old = reviewed.replace("2027.1.0", "2026.10.0")
        self.assertIn("niet nagelopen", " ".join(release.check("2027.1.0", self.changelog(), release=True, compliance=old)))
        self.assertIn("niet nagelopen", " ".join(release.check("2027.1.0", self.changelog(), release=True, compliance="")))
        self.assertIn("niet nagelopen", " ".join(release.check("2027.1.0", self.changelog(), release=True, compliance=reviewed.replace("2027.1.0", "2027.1.00"))))
        # Buiten een release telt het pakket niet mee.
        self.assertEqual(release.check("2027.1.0-dev", self.changelog(), compliance=old), [])

    def test_compliance_pack_has_review_line(self):
        text = (ROOT / release.COMPLIANCE_FILE).read_text(encoding="utf-8")
        self.assertRegex(text, r"(?m)^Nagelopen voor versie: \d{4}\.\d+\.\d+\s*$")

    def test_structure_problems(self):
        self.assertTrue(release.check("latest", self.changelog())[0].startswith("VERSION:"))
        self.assertTrue(release.check("2027.1.0", "# Iets anders\n"))
        twice = self.changelog() + "\n## [2027.1.0] - 2027-01-16\n"
        self.assertIn("twee keer", " ".join(release.check("2027.1.0", twice)))
        self.assertIn("geen geldige", " ".join(release.check("2027.1.0", self.changelog() + "\n## [2027.1.0-dev] - x\n")))


if __name__ == "__main__":
    unittest.main()


class PrepareGuardTest(unittest.TestCase):
    def test_prepare_refuses_when_version_is_already_a_release(self):
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            (root / "scripts").mkdir()
            script = root / "scripts" / "release.py"
            script.write_text((ROOT / "scripts" / "release.py").read_text(encoding="utf-8"), encoding="utf-8")
            (root / "VERSION").write_text("2027.1.0\n", encoding="utf-8")
            (root / "CHANGELOG.md").write_text(release.HEADER + release.UNRELEASED + "\n\nx\n", encoding="utf-8")
            Repo(folder).commit("chore: start")
            result = subprocess.run(["python3", str(script), "prepare", "2027.4.0"], cwd=folder, capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("alleen vanaf een -dev-versie", result.stderr)
            self.assertEqual((root / "VERSION").read_text(encoding="utf-8"), "2027.1.0\n")

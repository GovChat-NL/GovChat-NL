"""Unittests voor scripts/backup.py die zonder Docker draaien.

De hersteltest met een echte stack staat in tests/herstel/hersteltest.py.
"""
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import backup  # noqa: E402


class TempDir(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="backup-test-"))
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)


class EnvFileTest(TempDir):
    def test_leest_waarden_zoals_compose(self):
        env = self.dir / ".env"
        env.write_text("# uitleg\nGOVCHAT_BACKUP_DIR='/srv/backups'\nGOVCHAT_BACKUP_KEEP=3 # drie\n"
                       "export GOVCHAT_DATA_ROOT=\"/data\"\nLEEG=\nKAPOT\nMET_UITLEG=''   # standaard 7\n", encoding="utf-8")
        values = backup.read_env_file(env)
        self.assertEqual(values["GOVCHAT_BACKUP_DIR"], "/srv/backups")
        self.assertEqual(values["GOVCHAT_BACKUP_KEEP"], "3")
        self.assertEqual(values["GOVCHAT_DATA_ROOT"], "/data")
        self.assertEqual(values["LEEG"], "")
        self.assertNotIn("KAPOT", values)
        self.assertEqual(values["MET_UITLEG"], "")

    def test_omgeving_wint_en_standaarden(self):
        env = self.dir / ".env"
        env.write_text("GOVCHAT_DATA_ROOT=/data\nGOVCHAT_BACKUP_KEEP=3\n", encoding="utf-8")
        with mock.patch.object(backup, "REPO_ROOT", self.dir), \
                mock.patch.dict(os.environ, {"GOVCHAT_BACKUP_KEEP": "10"}, clear=False):
            os.environ.pop("GOVCHAT_BACKUP_DIR", None)
            os.environ.pop("GOVCHAT_DATA_ROOT", None)
            os.environ.pop("GOVCHAT_BACKUP_GPG_RECIPIENT", None)
            conf = backup.settings()
        self.assertEqual(conf["dir"], Path("/data/backups"))
        self.assertEqual(conf["keep"], 10)
        self.assertEqual(conf["recipient"], "")

    def test_ongeldig_aantal_wordt_geweigerd(self):
        with mock.patch.object(backup, "REPO_ROOT", self.dir), \
                mock.patch.dict(os.environ, {"GOVCHAT_BACKUP_KEEP": "zeven"}):
            with self.assertRaises(backup.Fout):
                backup.settings()


class PruneTest(TempDir):
    def test_ruimt_alleen_eigen_back_ups_op(self):
        names = [f"govchat-backup-2027010{i}-020000.tar" for i in range(1, 6)] + ["govchat-backup-20270106-020000.tar.gpg"]
        for name in names + ["iets-anders.tar", "govchat-backup-kapot.tar"]:
            (self.dir / name).write_text("x")
        removed = backup.prune(self.dir, 3)
        self.assertEqual([p.name for p in removed], names[:3])
        left = sorted(p.name for p in self.dir.iterdir())
        self.assertIn("iets-anders.tar", left)
        self.assertIn("govchat-backup-kapot.tar", left)
        self.assertEqual(backup.prune(self.dir, 0), [])


def make_archive(directory: Path, version: str = "2027.1.0", tamper: bool = False) -> Path:
    work = directory / "werk"
    work.mkdir()
    (work / "uploads.tar.gz").write_bytes(b"verzonnen inhoud")
    part = {"naam": "uploads", "soort": "bestanden", "bestand": "uploads.tar.gz",
            "sha256": backup.sha256(work / "uploads.tar.gz"), "bytes": 16}
    manifest = {"formaat": backup.FORMAT, "govchat_versie": version, "gemaakt": "2027-01-01T02:00:00+00:00",
                "compose_project": "govchat", "onderdelen": [part], "overgeslagen": []}
    (work / "manifest.json").write_text(json.dumps(manifest))
    if tamper:
        (work / "uploads.tar.gz").write_bytes(b"andere inhoud!!!")
    target = directory / "govchat-backup-20270101-020000.tar"
    backup.write_archive(work, target, "")
    shutil.rmtree(work)
    return target


class ArchiveTest(TempDir):
    def test_inpakken_en_controleren(self):
        archive = make_archive(self.dir)
        self.assertEqual(oct(archive.stat().st_mode & 0o777), "0o600")
        out = self.dir / "uit"
        out.mkdir()
        manifest = backup.unpack(archive, out)
        self.assertEqual(manifest["govchat_versie"], "2027.1.0")
        self.assertEqual((Path(manifest["_map"]) / "uploads.tar.gz").read_bytes(), b"verzonnen inhoud")

    def test_beschadigd_onderdeel_wordt_geweigerd(self):
        archive = make_archive(self.dir, tamper=True)
        out = self.dir / "uit"
        out.mkdir()
        with self.assertRaisesRegex(backup.Fout, "beschadigd"):
            backup.unpack(archive, out)

    def test_vreemde_paden_in_het_archief_worden_geweigerd(self):
        archive = self.dir / "govchat-backup-20270101-020000.tar"
        with tarfile.open(archive, "w") as tar:
            info = tarfile.TarInfo("../buiten.txt")
            tar.addfile(info)
        out = self.dir / "uit"
        out.mkdir()
        with self.assertRaisesRegex(backup.Fout, "Onverwacht"):
            backup.unpack(archive, out)

    def test_geen_manifest_is_geen_back_up(self):
        with self.assertRaisesRegex(backup.Fout, "manifest"):
            backup.verify(self.dir)

    @unittest.skipUnless(shutil.which("gpg"), "gpg ontbreekt")
    def test_versleutelen_en_ontsleutelen_met_gpg(self):
        home = self.dir / "gnupg"
        home.mkdir(mode=0o700)
        with mock.patch.dict(os.environ, {"GNUPGHOME": str(home)}):
            subprocess.run(["gpg", "--batch", "--passphrase", "", "--quick-gen-key", "herstel@example.test",
                            "default", "default", "never"], check=True, capture_output=True)
            work = self.dir / "werk"
            work.mkdir()
            (work / "manifest.json").write_text(json.dumps({"formaat": backup.FORMAT, "govchat_versie": "x",
                                                            "gemaakt": "nu", "onderdelen": []}))
            target = self.dir / "govchat-backup-20270101-020000.tar.gpg"
            backup.write_archive(work, target, "herstel@example.test")
            self.assertNotIn(b"manifest.json", target.read_bytes())
            out = self.dir / "uit"
            out.mkdir()
            self.assertEqual(backup.unpack(target, out)["govchat_versie"], "x")
            self.assertFalse((out / "archief.tar").exists(), "de onversleutelde tussenversie is opgeruimd")


class SettingsRestoreTest(TempDir):
    def archive(self, content: bytes) -> Path:
        source = self.dir / "bron"
        source.mkdir()
        (source / ".env").write_bytes(content)
        target = self.dir / "serverinstellingen.tar"
        with tarfile.open(target, "w") as tar:
            tar.add(source / ".env", arcname=".env")
        return target

    def test_ontbrekende_env_wordt_teruggezet(self):
        self.archive(b"A=1\n")
        repo = self.dir / "repo"
        repo.mkdir()
        with mock.patch.object(backup, "REPO_ROOT", repo):
            notes = backup.restore_settings(self.dir, {"bestand": "serverinstellingen.tar"}, overwrite=False)
        self.assertEqual((repo / ".env").read_bytes(), b"A=1\n")
        self.assertEqual(oct((repo / ".env").stat().st_mode & 0o777), "0o600")
        self.assertEqual(len(notes), 1)

    def test_afwijkende_env_blijft_staan(self):
        self.archive(b"A=1\n")
        repo = self.dir / "repo"
        repo.mkdir()
        (repo / ".env").write_bytes(b"A=2\n")
        with mock.patch.object(backup, "REPO_ROOT", repo):
            notes = backup.restore_settings(self.dir, {"bestand": "serverinstellingen.tar"}, overwrite=False)
        self.assertEqual((repo / ".env").read_bytes(), b"A=2\n")
        self.assertEqual((repo / ".env.uit-backup").read_bytes(), b"A=1\n")
        self.assertIn("N8N_ENCRYPTION_KEY", notes[0])


class RestoreGuardTest(TempDir):
    def test_andere_versie_wordt_geweigerd_voordat_er_iets_wijzigt(self):
        archive = make_archive(self.dir, version="2026.1.0")
        args = mock.Mock(bestand=str(archive), werkmap=str(self.dir / "werk"), andere_versie=False)
        with mock.patch.object(backup, "version", return_value="2027.1.0"), \
                mock.patch.object(backup, "Stack", side_effect=AssertionError("mag niet aan Docker komen")):
            with self.assertRaisesRegex(backup.Fout, "versie 2026.1.0"):
                backup.restore(args)


if __name__ == "__main__":
    unittest.main()

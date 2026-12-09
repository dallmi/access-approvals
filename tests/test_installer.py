"""The copy-paste installer must be current, pure ASCII, and reproduce every
bundled file byte for byte.   python3 tests/test_installer.py"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INSTALLER = ROOT / "install_access_approvals.py"
sys.path.insert(0, str(ROOT / "scripts"))
import build_installer  # noqa: E402


class InstallerTest(unittest.TestCase):
    def test_up_to_date(self):
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "build_installer.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_ascii(self):
        INSTALLER.read_bytes().decode("ascii")

    def test_writes_every_file_exactly(self):
        texts, bins = build_installer.bundled()
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "kit with space"
            r = subprocess.run([sys.executable, str(INSTALLER), str(target)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("Next steps", r.stdout)
            written = sorted(p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file())
            self.assertEqual(written, sorted([*texts, *bins]))
            for key in [*texts, *bins]:
                self.assertEqual((target / key).read_bytes(), (ROOT / key).read_bytes(), key)

    def test_rerun_leaves_tool_data_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            (target / "events").mkdir()
            (target / "events" / "keep.json").write_text("{}")
            (target / "workspace.json").write_text('{"app":"access-approvals"}')
            for _ in range(2):
                subprocess.run([sys.executable, str(INSTALLER), str(target)], check=True, capture_output=True)
            self.assertEqual((target / "events" / "keep.json").read_text(), "{}")
            self.assertEqual((target / "workspace.json").read_text(), '{"app":"access-approvals"}')

    def test_default_target_is_own_folder(self):
        texts, bins = build_installer.bundled()
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "Approval Desk"
            folder.mkdir()
            copy = folder / INSTALLER.name
            copy.write_bytes(INSTALLER.read_bytes())
            r = subprocess.run([sys.executable, str(copy)], capture_output=True, text=True, cwd=tmp)
            self.assertEqual(r.returncode, 0, r.stderr)
            written = sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())
            self.assertEqual(written, sorted([*texts, *bins, INSTALLER.name]))

    def test_foreign_readme_is_kept(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            (target / "README.md").write_text("# Project notes\n")
            for _ in range(2):
                subprocess.run([sys.executable, str(INSTALLER), str(target)], check=True, capture_output=True)
            self.assertEqual((target / "README.md").read_text(), "# Project notes\n")
            self.assertEqual((target / "README-access-approvals.md").read_bytes(), (ROOT / "README.md").read_bytes())

    def test_tricky_text_round_trips(self):
        sample = "a\\b ''' x' y'' — ä \U0001F600 end'"
        src = "FILES = {}\n" + build_installer.embed_text("t", sample)
        ns = {}
        exec(src, ns)
        self.assertEqual(ns["FILES"]["t"], sample)


if __name__ == "__main__":
    unittest.main(verbosity=2)

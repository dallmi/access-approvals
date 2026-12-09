"""The app is built from app/src; the committed single file must match the build.
    python3 tests/test_build.py"""
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "build_app.py"
APP = ROOT / "app" / "access-approvals.html"
sys.path.insert(0, str(ROOT / "scripts"))


class BuildTest(unittest.TestCase):
    def test_build_matches_committed_app(self):
        import build_app
        self.assertEqual(build_app.build(ROOT).encode("utf-8"), APP.read_bytes())

    def test_check_detects_stale(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "src"
            shutil.copytree(ROOT / "app" / "src", src)
            with open(src / "05-ui.js", "a", encoding="utf-8", newline="") as f:
                f.write("// stale\n")
            r = subprocess.run([sys.executable, str(SCRIPT), "--check", "--src", str(src)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            self.assertIn("is stale", r.stdout + r.stderr)


if __name__ == "__main__":
    unittest.main()

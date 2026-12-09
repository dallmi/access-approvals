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

    def test_core_files_are_bundled(self):
        import build_app
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "core").mkdir()
            (root / "core" / "a.js").write_text("export function a(){}\n", encoding="utf-8")
            (root / "core" / "b.js").write_text("import { a } from './a.js';\nexport const b = 1;\n", encoding="utf-8")
            shutil.copytree(ROOT / "app" / "src", root / "app" / "src")
            out = build_app.build(root, core_order=["a", "b"])
        self.assertIn("function a(){}", out)
        self.assertIn("const b = 1;", out)
        self.assertNotIn("import ", out.split("<script>")[1].split("(() => {")[0])
        self.assertNotRegex(out, r"(?m)^(import|export) ")

    def test_bundled_workflows_injected(self):
        import build_app
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            shutil.copytree(ROOT / "app" / "src", root / "app" / "src")
            (root / "workflows").mkdir()
            (root / "workflows" / "a.json").write_text('{"id": "wf-a", "name": "A"}', encoding="utf-8")
            out = build_app.build(root, core_order=[])
        self.assertIn("const BUNDLED_WORKFLOWS = [", out)
        self.assertIn('"id": "wf-a"', out)
        self.assertNotIn("const BUNDLED_WORKFLOWS = [];", out)

    def test_missing_placeholder_is_an_error(self):
        import build_app
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            shutil.copytree(ROOT / "app" / "src", root / "app" / "src")
            model = root / "app" / "src" / "04-model.js"
            model.write_text(model.read_text(encoding="utf-8").replace("const BUNDLED_WORKFLOWS = [];", ""), encoding="utf-8")
            (root / "workflows").mkdir()
            (root / "workflows" / "a.json").write_text("{}", encoding="utf-8")
            with self.assertRaises(SystemExit) as cm:
                build_app.build(root, core_order=[])
        self.assertIn("BUNDLED_WORKFLOWS", str(cm.exception))


if __name__ == "__main__":
    unittest.main()

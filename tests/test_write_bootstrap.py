"""write_bootstrap.py: writes the first admins into stamps/_bootstrap.json in the form the
tool reads (identity-stamp-flow.md), checks the folder, never overwrites.
Run with: python3 tests/test_write_bootstrap.py"""
import datetime as dt
import io
import json
import sys
import tempfile
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "power-automate" / "scripts"))
import write_bootstrap as wb  # noqa: E402

checks = []
with tempfile.TemporaryDirectory() as d:
    data = Path(d, "Approval Desk", "data")
    for f in ("events", "imports", "stamps"):
        (data / f).mkdir(parents=True)
    answers = iter([str(Path(d, "nope")), f'"{data}"', "", "not-an-address", "Anna.Keller@example.com, ben@example.com"])
    wb.ask = lambda prompt: next(answers)
    with redirect_stdout(io.StringIO()) as out:
        try:
            wb.main(root=d, today=dt.date(2026, 12, 10))
        except StopIteration:
            pass
    checks.append(("fehlen: state" in out.getvalue(), "missing subfolder is reported, nothing written"))
    checks.append((not (data / "stamps" / "_bootstrap.json").exists(), "no file while a subfolder is missing"))

    (data / "state").mkdir()
    answers = iter([f'"{data}"', "not-an-address", "Anna.Keller@example.com, ben@example.com"])
    wb.ask = lambda prompt: next(answers)
    with redirect_stdout(io.StringIO()):
        wb.main(root=d, today=dt.date(2026, 12, 10))
    got = json.loads((data / "stamps" / "_bootstrap.json").read_text())
    checks.append((got == {"admins": [{"email": "anna.keller@example.com", "from": "2026-12-10T00:00:00Z"},
                                      {"email": "ben@example.com", "from": "2026-12-10T00:00:00Z"}]},
                   "two admins, lower-cased, from today"))
    local = json.loads(Path(d, "_diagnostics", "automation.local.json").read_text())
    checks.append((local["data_folder_local"] == str(data), "data folder path kept on the machine"))

    before = (data / "stamps" / "_bootstrap.json").read_text()
    answers = iter([str(data)])
    wb.ask = lambda prompt: next(answers)
    with redirect_stdout(io.StringIO()) as out:
        wb.main(root=d)
    checks.append(((data / "stamps" / "_bootstrap.json").read_text() == before and "Nichts geaendert" in out.getvalue(),
                   "an existing file is never overwritten"))

fails = 0
for good, msg in checks:
    print(("ok   " if good else "FAIL ") + msg)
    fails += not good
sys.exit(1 if fails else 0)

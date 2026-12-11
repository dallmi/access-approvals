"""scripts/make_directory_csv.py turns the HR parquet into the directory CSV the tool imports.
    python3 tests/test_make_directory.py"""
import csv
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "make_directory_csv.py"
HEADER = ["GPN", "Name", "E-mail", "Line manager GPN", "Line manager", "Rank", "Division"]

# Two months; invented people. Leading-zero GPN, one row without e-mail, columns the script does not use.
ROWS = [
    # snapshot_year, snapshot_month, gpn, business_name, e_mail_address, supervisor_gpn, supervisor_name, corporate_title, gcrs_division_desc, other
    (2026, 10, "00012345", "Nia Roth", "nia.roth@example.com", "00099999", "Max Boss", "Associate", "Group Functions", "x"),
    (2026, 10, "00054321", "Old Entry", "old.entry@example.com", None, None, "Analyst", "Group Functions", "x"),
    (2026, 11, "00012345", "Nia Roth", "nia.roth@example.com", "00099999", "Max Boss", "Director", "Group Functions", "x"),
    (2026, 11, "00077777", "Tom Weber", "tom.weber@example.com", None, None, "Analyst", "Global Wealth Management", "x"),
    (2026, 11, "00088888", "No Mail", None, None, None, "Analyst", "Group Functions", "x"),
    (2026, 11, "00066666", "Blank Mail", "  ", None, None, "Analyst", "Group Functions", "x"),
]
COLS = ["snapshot_year", "snapshot_month", "gpn", "business_name", "e_mail_address", "supervisor_gpn", "supervisor_name", "corporate_title", "gcrs_division_desc", "other"]


def make_parquet(path):
    try:
        import duckdb
        con = duckdb.connect()
        con.execute("create table t (snapshot_year int, snapshot_month int, gpn varchar, business_name varchar, e_mail_address varchar, supervisor_gpn varchar, supervisor_name varchar, corporate_title varchar, gcrs_division_desc varchar, other varchar)")
        con.executemany("insert into t values (?,?,?,?,?,?,?,?,?,?)", ROWS)
        con.execute("copy t to '%s' (format parquet)" % path)
        return True
    except ImportError:
        pass
    try:
        import pandas as pd
        import pyarrow  # noqa: F401
        pd.DataFrame(ROWS, columns=COLS).to_parquet(path)
        return True
    except ImportError:
        return False


def run(*args):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], capture_output=True, text=True)


def read(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        return list(csv.reader(f))


def check(cond, msg):
    if not cond:
        print("FAIL:", msg)
        sys.exit(1)


def main():
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        pq = d / "hr.parquet"
        if not make_parquet(pq):
            print("SKIP: neither duckdb nor pandas+pyarrow is installed")
            return
        out = d / "dir.csv"
        r = run(pq, out)
        check(r.returncode == 0, "latest month runs: " + r.stderr)
        rows = read(out)
        check(rows[0] == HEADER, "header: %r" % rows[0])
        check(sorted(x[0] for x in rows[1:]) == ["00012345", "00077777"], "latest month only, leading zero kept, no e-mail dropped: %r" % rows[1:])
        check(next(x for x in rows if x[0] == "00012345") == ["00012345", "Nia Roth", "nia.roth@example.com", "00099999", "Max Boss", "Director", "Group Functions"], "row content")
        check(r.stdout.strip() == "2 people, month 2026-11, 2 without e-mail skipped", "summary: %r" % r.stdout)

        out2 = d / "old.csv"
        r = run(pq, out2, "--month", "2026-10")
        check(r.returncode == 0, "--month runs: " + r.stderr)
        rows = read(out2)
        check(sorted(x[0] for x in rows[1:]) == ["00012345", "00054321"] and rows[1:][0][5] in ("Associate", "Analyst"), "--month picks the older month: %r" % rows)
        check(r.stdout.strip() == "2 people, month 2026-10, 0 without e-mail skipped", "summary old: %r" % r.stdout)

        r = run(pq, d / "x.csv", "--month", "2025-01")
        check(r.returncode != 0 and not (d / "x.csv").exists(), "an unknown month fails without writing")

        for bad in (ROOT / "samples" / "never-written.csv", ROOT / "directory.csv"):
            r = run(pq, bad)
            check(r.returncode == 2 and "refusing to write into the repository" in (r.stderr + r.stdout), "refuses an output path inside the repository: %r %r" % (r.returncode, r.stderr))
            check(not bad.exists(), "nothing written inside the repository")
    print("ok: make_directory_csv")


main()

"""Turn the consolidated HR parquet into the people-directory CSV the tool imports.

    python scripts/make_directory_csv.py <hr.parquet> <out.csv> [--month YYYY-MM]

Takes the rows of the latest snapshot_year/snapshot_month (or of --month) and writes
the seven fields the tool uses: GPN, Name, E-mail, Line manager GPN, Line manager,
Rank, Division. GPNs stay text (leading zeros kept); rows without an e-mail are dropped.

The output holds personal data: it must never be written inside this repository.
Reads with DuckDB if installed, else pandas with pyarrow.
"""
import argparse
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HEADER = ["GPN", "Name", "E-mail", "Line manager GPN", "Line manager", "Rank", "Division"]
SOURCE = ["gpn", "business_name", "e_mail_address", "supervisor_gpn", "supervisor_name", "corporate_title", "gcrs_division_desc"]


def inside_repo(path):
    p = Path(path).resolve()
    return p == ROOT or ROOT in p.parents


def load(parquet):
    """All rows of the parquet as a list of dicts (only the columns used)."""
    cols = ["snapshot_year", "snapshot_month"] + SOURCE
    try:
        import duckdb
        con = duckdb.connect()
        sel = ", ".join('"%s"' % c for c in cols)
        cur = con.execute("select %s from read_parquet(?)" % sel, [str(parquet)])
        return [dict(zip(cols, r)) for r in cur.fetchall()]
    except ImportError:
        pass
    try:
        import pandas as pd
        import pyarrow  # noqa: F401
    except ImportError:
        sys.exit("need duckdb, or pandas with pyarrow (pip install duckdb)")
    df = pd.read_parquet(parquet, columns=cols)
    df = df.astype(object).where(df.notna(), None)
    return df.to_dict("records")


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v != v:
        return ""
    return str(v).strip()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("parquet", help="consolidated HR parquet")
    ap.add_argument("out", help="CSV to write (outside the repository)")
    ap.add_argument("--month", help="YYYY-MM, default: the latest month in the file")
    a = ap.parse_args(argv)

    if inside_repo(a.out):
        print("refusing to write into the repository: %s" % Path(a.out).resolve(), file=sys.stderr)
        return 2
    if a.month and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", a.month):
        print("--month must look like 2026-11", file=sys.stderr)
        return 2

    rows = load(a.parquet)
    ym = lambda r: (int(r["snapshot_year"]), int(r["snapshot_month"]))
    months = {ym(r) for r in rows if r["snapshot_year"] is not None and r["snapshot_month"] is not None}
    if a.month:
        month = (int(a.month[:4]), int(a.month[5:]))
        if month not in months:
            print("month %s not in the file (has %s .. %s)" % (a.month, "%04d-%02d" % min(months), "%04d-%02d" % max(months)) if months else "no rows with a month in the file", file=sys.stderr)
            return 1
    elif months:
        month = max(months)
    else:
        print("no rows with snapshot_year/snapshot_month in the file", file=sys.stderr)
        return 1

    people, skipped = [], 0
    for r in rows:
        if r["snapshot_year"] is None or r["snapshot_month"] is None or ym(r) != month:
            continue
        out = [text(r[c]) for c in SOURCE]
        if not out[2]:
            skipped += 1
            continue
        people.append(out)
    with open(a.out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(HEADER)
        w.writerows(people)
    print("%d people, month %04d-%02d, %d without e-mail skipped" % (len(people), month[0], month[1], skipped))
    return 0


if __name__ == "__main__":
    sys.exit(main())

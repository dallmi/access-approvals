"""Turn the consolidated HR parquet into the people-directory CSV the tool imports.

    python scripts/make_directory_csv.py <hr.parquet> <out.csv> [--month YYYY-MM]

Takes the rows of the latest snapshot_year/snapshot_month (or of --month) and writes
the seven fields the tool uses: GPN, Name, E-mail, Line manager GPN, Line manager,
Rank, Division. GPNs stay text (leading zeros kept); rows without an e-mail are dropped.

The output holds personal data: it must never be written inside this repository.
Reads with DuckDB if installed, else pandas with pyarrow; only the chosen month is loaded.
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


def _pandas():
    try:
        import pandas as pd
        import pyarrow  # noqa: F401
    except ImportError:
        sys.exit("need duckdb, or pandas with pyarrow (pip install duckdb)")
    return pd


def _duckdb():
    try:
        import duckdb
    except ImportError:
        return None
    return duckdb.connect()


def months_in(parquet):
    """{(year, month): [(raw year, raw month), ...]}: the months in the file; only the two month columns are read."""
    con = _duckdb()
    if con is not None:
        pairs = con.execute('select distinct "snapshot_year", "snapshot_month" from read_parquet(?) '
                            'where "snapshot_year" is not null and "snapshot_month" is not null', [str(parquet)]).fetchall()
    else:
        df = _pandas().read_parquet(parquet, columns=["snapshot_year", "snapshot_month"]).dropna().drop_duplicates()
        pairs = [tuple(x) for x in df.itertuples(index=False)]
    out = {}
    for y, m in pairs:
        out.setdefault((int(y), int(m)), []).append((y, m))
    return out


def load_month(parquet, raw_pairs):
    """The rows of one month as dicts (only the columns used); the month is filtered while reading."""
    con = _duckdb()
    if con is not None:
        sel = ", ".join('"%s"' % c for c in SOURCE)
        where = " or ".join('("snapshot_year" = ? and "snapshot_month" = ?)' for _ in raw_pairs)
        cur = con.execute("select %s from read_parquet(?) where %s" % (sel, where), [str(parquet)] + [v for p in raw_pairs for v in p])
        return [dict(zip(SOURCE, r)) for r in cur.fetchall()]
    filters = [[("snapshot_year", "==", y), ("snapshot_month", "==", m)] for y, m in raw_pairs]
    df = _pandas().read_parquet(parquet, columns=SOURCE, filters=filters)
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

    found = months_in(a.parquet)
    months = set(found)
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
    for r in load_month(a.parquet, found[month]):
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

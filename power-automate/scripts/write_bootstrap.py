"""Write stamps/_bootstrap.json, the list of first admins (Python standard library only).

The tool takes its first admins only from this file in the protected stamps/ folder
(power-automate/identity-stamp-flow.md, "First admins"). The site owner writes it once,
before the folder is set up in the tool. This script asks for the local path of the
synced data folder and the e-mail address(es) of the first admin(s), and writes:

  { "admins": [ { "email": "<address>", "from": "<today>T00:00:00Z" } ] }

It never overwrites an existing file: to change admins later, edit the file (set "until"
on an entry; never delete an entry).

Run in the Anaconda Prompt:
  python <install folder>\\power-automate\\scripts\\write_bootstrap.py
"""
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FOLDERS = ("events", "imports", "stamps", "state")


def ask(prompt):
    return input(prompt + " ").strip()


def check_folder(raw):
    """The data folder from a path the user pasted (Explorer address bar, with or without quotes).
    Returns (Path, missing subfolders) or (None, None)."""
    p = Path(raw.strip().strip('"').strip())
    if not raw.strip() or not p.is_dir():
        return None, None
    return p, [f for f in FOLDERS if not (p / f).is_dir()]


def bootstrap(emails, today):
    return {"admins": [{"email": e.strip().lower(), "from": f"{today.isoformat()}T00:00:00Z"} for e in emails]}


def main(root=None, today=None):
    root = Path(root or ROOT)
    today = today or dt.date.today()
    local_file = root / "_diagnostics" / "automation.local.json"
    try:
        local = json.loads(local_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        local = {}
    print("Erste Admins fuer das Tool festlegen (stamps/_bootstrap.json).\n")
    print("   Im Explorer den synchronisierten Ordner 'data' oeffnen (darin events, imports, stamps, state),")
    print("   oben in die Adresszeile klicken, Strg+C.")
    while True:
        folder, missing = check_folder(ask("   Pfad hier einfuegen (Rechtsklick), dann Enter:"))
        if folder is None:
            print("   Diesen Ordner gibt es nicht. Bitte den Pfad aus der Adresszeile des Explorers kopieren.")
            continue
        if missing:
            print("   In diesem Ordner fehlen: " + ", ".join(missing) + ". Ist es der Ordner 'data'?")
            continue
        break
    target = folder / "stamps" / "_bootstrap.json"
    if target.exists():
        print(f"\n   {target} gibt es schon. Nichts geaendert.")
        print("   Admins aendern: die Datei im Editor oeffnen (siehe identity-stamp-flow.md, 'First admins').")
        return 0
    print("\n   E-Mail-Adresse, mit der du dich bei Microsoft 365 anmeldest (wie in Outlook oben rechts).")
    print("   Mehrere Admins mit Komma trennen.")
    while True:
        emails = [e for e in re.split(r"[,;\s]+", ask("   E-Mail:")) if e]
        if emails and all(EMAIL.match(e) for e in emails):
            break
        print("   Das ist keine gueltige E-Mail-Adresse.")
    target.write_text(json.dumps(bootstrap(emails, today), indent=2) + "\n", encoding="utf-8")
    local["data_folder_local"] = str(folder)
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(local, indent=2), encoding="utf-8")
    print(f"\n   Geschrieben: {target}")
    print("   Warte, bis OneDrive die Datei hochgeladen hat (gruener Haken im Explorer), dann weiter")
    print("   mit dem naechsten Schritt in power-automate\\EINRICHTEN.md.")
    return 0


if __name__ == "__main__":
    try:
        code = main()
    except KeyboardInterrupt:
        print("\nAbgebrochen.")
        code = 1
    if os.name == "nt" and sys.stdin and sys.stdin.isatty():
        input("\nEnter zum Schliessen.")
    sys.exit(code)

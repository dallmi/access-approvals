"""Prepare the Power Automate flows for the flow factory (Python standard library only, 3.8+).

The flow definitions in power-automate/definitions/ hold placeholders instead of the
team's SharePoint site, library and folder, so that no address of the tenant ever goes
into the repository. This script asks once for the address of the data folder, fills
the placeholders and puts one finished definition after the other on the clipboard.
You paste each into the flow "ZZ Flow factory" (Ausfuehren -> definitionJson).

Run in the Anaconda Prompt, from anywhere:
  python <install folder>\\power-automate\\scripts\\prepare_flows.py            all flows
  python <install folder>\\power-automate\\scripts\\prepare_flows.py approval   only these
  python <install folder>\\power-automate\\scripts\\prepare_flows.py test-mail  the throwaway test flow
  python <install folder>\\power-automate\\scripts\\prepare_flows.py test-export  test: read a new export
  python <install folder>\\power-automate\\scripts\\prepare_flows.py rotation-exports rotation-exports-monday
                                                  reminders from the exports folder, test mode; --live for real

The answers are kept only on this machine, in _diagnostics\\automation.local.json.
The filled definitions are also written to _diagnostics\\flows\\ for reference.
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import urllib.parse
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFINITIONS = HERE.parent / "definitions"
ROOT = HERE.parents[1]

# Order matters: the stamp flows must exist before the tool writes its first event.
FLOWS = [
    ("identity-stamp-events", "Identitaets-Stempel fuer events/"),
    ("identity-stamp-imports", "Identitaets-Stempel fuer imports/"),
    ("approval", "Freigabe in Teams/Outlook"),
    ("reminder", "Erinnerung per E-Mail (werktags 8 Uhr)"),
    ("rotation-reminder", "Passwort-Rotation: Erinnerung woechentlich (Montag 8 Uhr)"),
]
# Only by name, never in "all flows": flows for functions the team switches on in the tool first
# (Settings, Rotation reminders): escalation of overdue passwords and reminders sent by hand.
EXTRA_FLOWS = [
    ("rotation-escalation", "Passwort-Rotation: Eskalation ueberfaelliger Passwoerter (Montag 8:30 Uhr)"),
    ("rotation-reminder-now", "Passwort-Rotation: Erinnerung von Hand aus dem Tool"),
]
# Only by name: reminders straight from the two exports in a SharePoint folder. Test mode unless --live
# is given: every mail goes to the tester, with its own send log (power-automate/ERINNERUNGEN-AUS-EXPORTEN.md).
EXPORT_FLOWS = [
    ("rotation-exports", "Passwort-Erinnerungen bei neuem Export"),
    ("rotation-exports-monday", "Passwort-Erinnerungen jeden Montag 8 Uhr"),
]
LEAD_DAYS, TEST_LEAD_DAYS = 30, 60                       # the test looks further ahead, to have something to show
# Only by name, never in "all flows": throwaway flows that mail only the tester. test-mail every
# 5 minutes until STOP_HOURS after it was prepared (power-automate/TEST-ERINNERUNG.md); test-export
# for every new .xlsx in the exports folder (power-automate/TEST-EXPORT-ORDNER.md).
TEST_FLOWS = [
    ("test-mail", "Test: Erinnerungs-Mail alle 5 Minuten (Wegwerf-Flow)"),
    ("test-export", "Test: neuen Export im SharePoint-Ordner lesen (Wegwerf-Flow)"),
]
STOP_HOURS = 3
EMAIL = re.compile(r"^[^@\s;,]+@[^@\s;,]+\.[^@\s;,]+$")

SITE_HOST = re.compile(r"^https://([A-Za-z0-9-]+\.sharepoint\.com)(/.*)?$", re.I)


# ------------------------------------------------------------------ address of the data folder
def parse_folder_address(raw):
    """Site URL and site-relative folder path from any SharePoint address of a folder:
    the address bar (.../Forms/AllItems.aspx?id=...), a sharing link (/:f:/r/...) or a plain path.
    Returns {"site": "https://<tenant>.sharepoint.com/teams/X", "folder": "/Shared Documents/A/B"} or None."""
    url = raw.strip().strip('"').strip()
    m = SITE_HOST.match(url)
    if not m:
        return None
    host = m.group(1)
    parts = urllib.parse.urlsplit(url)
    query = urllib.parse.parse_qs(parts.query)
    path = urllib.parse.unquote(parts.path)
    if "id" in query:                                     # library view: the folder is in ?id=
        path = urllib.parse.unquote(query["id"][0])
    link = re.match(r"^/:[a-z]:/r(/.*)$", path, re.I)     # sharing link with the real path
    if link:
        path = link.group(1)
    elif re.match(r"^/:[a-z]:/", path, re.I):             # /:f:/s/... has no path, only a token
        return None
    segs = [s for s in path.split("/") if s]
    if len(segs) < 4 or segs[0].lower() not in ("sites", "teams"):
        return None                                       # needs /sites|teams/<site>/<library>/<folder>
    if any(s.lower() == "forms" or s.lower().endswith(".aspx") for s in segs[2:]):
        return None                                       # a library view without a folder
    return {"site": f"https://{host}/{segs[0]}/{segs[1]}", "folder": "/" + "/".join(segs[2:])}


GUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)


def library_id(raw):
    """The library's id from the address of its settings page (...listedit.aspx?List=%7B<id>%7D)
    or from the id itself. Power Automate stores this id when a library is picked in the designer;
    the library's name was not found by the factory (2026-12-09)."""
    text = urllib.parse.unquote(raw.strip().strip('"'))
    m = re.search(r"[?&]List=\{?(" + GUID.pattern + r")\}?", text, re.I) or GUID.fullmatch(text.strip("{} "))
    if not m:
        return None
    return (m.group(1) if m.re is not GUID else m.group(0)).lower()


# ------------------------------------------------------------------ the action that runs the Office Script
RUN_SCRIPT = "__RUN_SCRIPT__"


def parse_run_script(raw):
    """Operation and fixed parameters from the code view of an Excel action "Skript ausfuehren".
    Returns (result, "") or (None, what is wrong)."""
    try:
        inputs = json.loads(raw.strip().lstrip("\ufeff"))["inputs"]
        host, params = inputs["host"], inputs["parameters"]
        operation, api = host["operationId"], host["apiId"]
    except (ValueError, KeyError, TypeError):
        return None, "Das ist nicht die Codeansicht einer Aktion. Aktion anklicken, Reiter 'Codeansicht', alles kopieren."
    if not api.endswith("/shared_excelonlinebusiness") or operation not in ("RunScriptProd", "RunScriptProdV2"):
        return None, f"Das ist die falsche Aktion ({operation}). Gebraucht wird Excel Online (Business), 'Skript ausfuehren'."
    needed = ["source", "drive", "scriptId"] + (["scriptSource", "scriptDrive"] if operation == "RunScriptProdV2" else [])
    missing = [k for k in needed if not params.get(k)]
    if missing:
        return None, "In der Aktion fehlt noch eine Auswahl: " + ", ".join(missing) + "."
    if params["source"] == "me":
        return None, "Als Speicherort ist OneDrive gewaehlt. Es muss die SharePoint-Seite mit dem Export-Ordner sein."
    return {"operation": operation, "parameters": {k: params[k] for k in needed}}, ""


def use_run_script(node, run):
    """Put the picked script and library into every action marked __RUN_SCRIPT__; its own file stays."""
    if isinstance(node, list):
        return [use_run_script(v, run) for v in node]
    if not isinstance(node, dict):
        return node
    node = {k: use_run_script(v, run) for k, v in node.items()}
    if isinstance(node.get("host"), dict) and node["host"].get("operationId") == RUN_SCRIPT:
        node["host"]["operationId"] = run["operation"]
        node["parameters"] = {**run["parameters"], **node["parameters"]}
    return node


# ------------------------------------------------------------------ filling the definitions
def fill(template_text, values):
    """Replace the placeholders. Values are inserted as JSON string content, so quotes or
    backslashes in a folder name cannot break the definition."""
    out = template_text
    values = dict(values)
    run = values.pop(RUN_SCRIPT, None)
    if run:
        out = json.dumps(use_run_script(json.loads(out), run))
    for key, val in values.items():
        out = out.replace(key, json.dumps(val)[1:-1])
    left = sorted(set(re.findall(r"__[A-Z_]+__", out)))
    if left:
        raise ValueError("placeholders not filled: " + ", ".join(left))
    return drop_empty_sender(json.loads(out))


def drop_empty_sender(node):
    """Without a sender the mail action must not carry the field at all: it then sends as before,
    from the mailbox of the Outlook connection."""
    if isinstance(node, dict):
        return {k: drop_empty_sender(v) for k, v in node.items() if not (k == "emailMessage/From" and v == "")}
    if isinstance(node, list):
        return [drop_empty_sender(v) for v in node]
    return node


def values_for(settings):
    return {"__SITE_URL__": settings["site"], "__FOLDER__": settings["folder"], "__LIBRARY__": settings["library"]}


def test_values(email, now=None):
    """Placeholders of the test flow: the address it mails, and the UTC time after which it sends nothing."""
    now = now or dt.datetime.now(dt.timezone.utc)
    stop = (now + dt.timedelta(hours=STOP_HOURS)).strftime("%Y-%m-%dT%H:%M:00Z")
    return {"__TEST_TO__": email, "__STOP_AT__": stop}


# ------------------------------------------------------------------ small helpers (replaced in tests)
def ask(prompt):
    return input(prompt + " ").strip()


def clipboard_get():
    """The clipboard as text: a code view has many lines, pasted into the window each would count as an answer."""
    command = (["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw"]
               if os.name == "nt" else ["pbpaste"])
    try:
        return subprocess.run(command, capture_output=True, check=True).stdout.decode("utf-8", "replace")
    except (OSError, subprocess.CalledProcessError):
        return ""


def clipboard_set(text):
    try:
        if os.name == "nt":
            subprocess.run(["clip"], input=text.encode("utf-16-le"), check=True)
            return True
        if sys.platform == "darwin":
            subprocess.run(["pbcopy"], input=text.encode("utf-8"), check=True)
            return True
    except (OSError, subprocess.CalledProcessError):
        pass
    return False


# ------------------------------------------------------------------ main
def load_settings(local_file):
    try:
        return json.loads(local_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def get_settings(local_file, key="flows"):
    """Site, folder and library id of the tool's data folder (key "flows") or of the exports folder ("exports")."""
    data = load_settings(local_file)
    flows = data.get(key) or {}
    name = "Daten-Ordner" if key == "flows" else "Export-Ordner"
    if flows.get("site") and flows.get("folder") and GUID.fullmatch(flows.get("library") or ""):
        print(f"   Gespeichert: {name} {flows['folder']}, Bibliothek-ID {flows['library']}")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return flows
    if key == "flows":
        print("\n   Oeffne in Edge den Daten-Ordner des Tools in SharePoint (der Ordner, in dem")
        print("   events, imports, stamps und state liegen) und kopiere die Adresse aus der Adresszeile.")
    else:
        print("\n   Oeffne in Edge den Export-Ordner in SharePoint (dort landen die Excel-Exporte, NICHT der")
        print("   Daten-Ordner des Tools) und kopiere die Adresse aus der Adresszeile.")
    while True:
        found = parse_folder_address(ask("   Adresse hier einfuegen (Rechtsklick), dann Enter:"))
        if found:
            break
        print("   Das ist keine Ordner-Adresse. Bitte den Ordner selbst oeffnen (nicht nur 'Dokumente')")
        print("   und die Adresse aus der Adresszeile kopieren.")
    print("\n   Jetzt die ID der Bibliothek: in Edge die Bibliothek oeffnen (z.B. 'Dokumente') ->")
    print("   Zahnrad oben rechts -> 'Bibliothekseinstellungen' (ggf. 'Weitere Bibliothekseinstellungen').")
    print("   Die Adresse dieser Seite enthaelt 'List=...'. Sie aus der Adresszeile kopieren.")
    while True:
        lib = library_id(ask("   Adresse der Bibliothekseinstellungen hier einfuegen (Rechtsklick), dann Enter:"))
        if lib:
            break
        print("   Darin ist keine ID zu finden. Es muss die Seite 'Bibliothekseinstellungen' sein (Adresse mit 'List=').")
    flows = {"site": found["site"], "folder": found["folder"], "library": lib}
    data[key] = flows
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    print(f"   Gespeichert (nur auf diesem Rechner): Ordner {flows['folder']}, Bibliothek-ID {lib}")
    return flows


def get_test_email(local_file):
    data = load_settings(local_file)
    saved = data.get("test_email") or ""
    if EMAIL.match(saved):
        print(f"   Gespeichert: Test-Mails gehen an {saved}")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   An welche Adresse soll der Test-Flow schreiben? Deine eigene (wie in Outlook oben rechts).")
    while True:
        email = ask("   E-Mail:")
        if EMAIL.match(email):
            break
        print("   Das ist keine gueltige E-Mail-Adresse (genau eine Adresse).")
    data["test_email"] = email
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return email


def get_label(local_file):
    """Id of the sensitivity label every mail carries (Exchange rejects unlabelled mails from
    Power Platform). Read from the code view of a mail action where the label was picked by hand."""
    data = load_settings(local_file)
    saved = data.get("sensitivity_label") or ""
    if GUID.fullmatch(saved):
        print(f"   Gespeichert: Vertraulichkeitsbezeichnung {saved}")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   Mails aus Power Automate brauchen eine Vertraulichkeitsbezeichnung. Ihre ID steht in der")
    print("   Codeansicht einer Mail-Aktion, in der du die Bezeichnung von Hand gewaehlt hast")
    print("   (Zeile \"emailMessage/Sensitivity\"), siehe power-automate\\TEST-ERINNERUNG.md.")
    while True:
        raw = ask("   ID hier einfuegen (Rechtsklick), dann Enter:")
        m = GUID.search(raw)
        if m:
            break
        print("   Darin ist keine ID (Form 1a2b3c4d-...-...) zu finden.")
    label = m.group(0).lower()
    data = load_settings(local_file)
    data["sensitivity_label"] = label
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return label


def get_run_script(local_file):
    data = load_settings(local_file)
    saved = data.get("run_script") or {}
    if saved.get("operation") and saved.get("parameters"):
        print("   Gespeichert: Aktion 'Skript ausfuehren'")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   Probe-Flow in Power Automate: Aktion 'Skript ausfuehren' anklicken, Reiter 'Codeansicht',")
    print("   alles kopieren (power-automate\\TEST-EXPORT-ORDNER.md, Schritt 3). Nicht hier einfuegen.")
    while True:
        ask("   Kopiert? Dann hier nur Enter druecken.")
        run, problem = parse_run_script(clipboard_get())
        if run:
            break
        print("   " + problem)
    data["run_script"] = run
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    print("   Gespeichert (nur auf diesem Rechner).")
    return run


def get_team_mailbox(local_file):
    data = load_settings(local_file)
    saved = data.get("team_mailbox") or ""
    if EMAIL.match(saved):
        print(f"   Gespeichert: Team-Postfach {saved}")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   Team-Postfach: bekommt jede Erinnerung in Kopie, dazu Konten ohne Access Admin und Hinweise")
    print("   auf fehlende Exporte. Im Testmodus geht dorthin keine Mail.")
    while True:
        mailbox = ask("   E-Mail des Team-Postfachs:").lower()
        if EMAIL.match(mailbox):
            break
        print("   Das ist keine gueltige E-Mail-Adresse (genau eine Adresse).")
    data["team_mailbox"] = mailbox
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return mailbox


def get_gaps_to(local_file, suggested=""):
    """Who gets the mail about gaps in the data (accounts without an Access Admin and the like), in test and live."""
    data = load_settings(local_file)
    saved = data.get("gaps_to") or ""
    if EMAIL.match(saved):
        print(f"   Gespeichert: Mail zu Luecken in den Daten geht an {saved}")
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   Wer bekommt die Mail zu Luecken in den Daten (Konten ohne Access Admin, Berechtigungen ohne Safe)?")
    print("   Sie geht auch im Echtbetrieb nur an diese eine Adresse." + (f" Enter = {suggested}" if suggested else ""))
    while True:
        email = ask("   E-Mail:").lower() or suggested.lower()
        if EMAIL.match(email):
            break
        print("   Das ist keine gueltige E-Mail-Adresse (genau eine Adresse).")
    data["gaps_to"] = email
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return email


def mode_values(live):
    """Test and live differ in the window, the send log and the flow's name; a test never marks anybody as reminded."""
    return {"__MODE__": "live" if live else "test", "__LEAD_DAYS__": str(LEAD_DAYS if live else TEST_LEAD_DAYS),
            "__LOG_FILE__": "password-reminder-log" + ("" if live else "-test") + ".json", "__SUFFIX__": "" if live else " (test)"}


def get_sender(local_file):
    """Optional sender of the rotation mails (a shared mailbox); "" = the mailbox of the Outlook connection."""
    data = load_settings(local_file)
    saved = data.get("mail_from")
    if saved == "" or EMAIL.match(saved or ""):
        print("   Gespeichert: Absender " + (saved or "ist das Postfach der Outlook-Verbindung (wie bisher)"))
        if ask("   Weiter damit? [J/n]").lower() not in ("n", "nein"):
            return saved
    print("\n   Sollen die Rotations-Mails von einem gemeinsamen Postfach kommen? Dann dessen Adresse eingeben.")
    print("   Leer lassen + Enter: Absender ist wie bisher das Postfach der Outlook-Verbindung.")
    print("   Das Konto der Outlook-Verbindung braucht dafuer das Recht 'Send on Behalf' auf dem Postfach,")
    print("   siehe power-automate\\ABSENDER.md.")
    while True:
        sender = ask("   Absender-Adresse (oder leer):")
        if not sender or EMAIL.match(sender):
            break
        print("   Das ist keine gueltige E-Mail-Adresse (genau eine Adresse).")
    data["mail_from"] = sender
    local_file.parent.mkdir(exist_ok=True)
    local_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return sender


def main(argv=None, root=None, now=None):
    root = Path(root or ROOT)
    args = argv if argv is not None else sys.argv[1:]
    wanted, live = [a for a in args if not a.startswith("-")], "--live" in args
    by_name = EXTRA_FLOWS + EXPORT_FLOWS + TEST_FLOWS
    unknown = [w for w in wanted if w not in dict(FLOWS + by_name)]
    if unknown:
        print("Unbekannt: " + ", ".join(unknown) + ". Moeglich: " + ", ".join(k for k, _ in FLOWS + by_name))
        return 2
    if [a for a in args if a.startswith("-") and a != "--live"] or (live and set(wanted) - set(dict(EXPORT_FLOWS)) or live and not wanted):
        print("--live gibt es nur fuer: " + ", ".join(k for k, _ in EXPORT_FLOWS))
        return 2
    flows = [(k, t) for k, t in FLOWS if not wanted or k in wanted] + [(k, t) for k, t in by_name if k in wanted]
    diag = root / "_diagnostics"
    local_file = diag / "automation.local.json"
    print("Flows fuer die Flow-Fabrik vorbereiten.")
    values = {}
    if any(k not in dict(TEST_FLOWS) for k, _ in flows):     # the test flows do not touch the tool's data
        values.update(values_for(get_settings(local_file)))
    from_exports = [k for k in wanted if k in dict(EXPORT_FLOWS)]
    if "test-export" in wanted or from_exports:
        exports = get_settings(local_file, "exports")
        values.update({"__EXPORT_SITE__": exports["site"], "__EXPORT_FOLDER__": exports["folder"],
                       "__EXPORT_LIBRARY__": exports["library"], RUN_SCRIPT: get_run_script(local_file)})
    if any(k in dict(TEST_FLOWS) for k, _ in flows):
        values.update(test_values(get_test_email(local_file), now))
    if from_exports:
        values.update(mode_values(live))
        values["__TEAM_MAILBOX__"] = get_team_mailbox(local_file)
        values["__TEST_TO__"] = "" if live else values.get("__TEST_TO__") or get_test_email(local_file)
        values["__GAPS_TO__"] = get_gaps_to(local_file, load_settings(local_file).get("test_email") or "")
        print("   ECHTBETRIEB: Die Mails gehen an die Access Admins." if live else "   Testmodus: Alle Mails gehen nur an dich.")
    if "test-mail" in wanted:
        print(f"   Der Test-Flow schickt bis {values['__STOP_AT__']} (UTC, also {STOP_HOURS} Stunden ab jetzt) Mails, danach nichts mehr.")
    if any("__LABEL_ID__" in (DEFINITIONS / f"{k}.json").read_text(encoding="utf-8") for k, _ in flows):
        values["__LABEL_ID__"] = get_label(local_file)
    if any("__SEND_FROM__" in (DEFINITIONS / f"{k}.json").read_text(encoding="utf-8") for k, _ in flows):
        values["__SEND_FROM__"] = get_sender(local_file)
    out_dir = diag / "flows"
    out_dir.mkdir(parents=True, exist_ok=True)
    for i, (key, title) in enumerate(flows, 1):
        template = (DEFINITIONS / f"{key}.json").read_text(encoding="utf-8")
        definition = fill(template, {k: v for k, v in values.items() if k in template})
        text = json.dumps(definition, separators=(",", ":"), ensure_ascii=True)
        (out_dir / f"{key}.json").write_text(json.dumps(definition, indent=2), encoding="utf-8")
        print(f"\n== Flow {i} von {len(flows)}: {title}  ({definition.get('displayName')})")
        while True:
            if clipboard_set(text):
                print("   Liegt in der Zwischenablage. In Power Automate: 'ZZ Flow factory' -> Ausfuehren")
                print("   -> ins Feld definitionJson klicken -> Strg+V -> Flow ausfuehren -> Fertig.")
            else:
                print(f"   Zwischenablage nicht verfuegbar. Inhalt von _diagnostics\\flows\\{key}.json kopieren.")
            c = ask("   Danach Enter. (w = nochmal in die Zwischenablage, s = ueberspringen)").lower()
            if c != "w":
                break
    print("\nFertig. Die neuen Flows stehen unter 'Meine Flows', ausgeschaltet.")
    if values.get("__SEND_FROM__"):
        print(f"Absender {values['__SEND_FROM__']}: vor dem Einschalten in jedem Mail-Schritt die Outlook-Verbindung")
        print("pruefen (Schritt 3 in power-automate\\ABSENDER.md).")
    if "test-export" in wanted:
        print("Export-Test: jetzt weiter mit Schritt 5 in power-automate\\TEST-EXPORT-ORDNER.md (Einschalten).")
    if "test-mail" in wanted:
        print("Test-Flow: jetzt weiter mit Schritt 3 in power-automate\\TEST-ERINNERUNG.md (Einschalten).")
    if from_exports:
        print("Passwort-Erinnerungen: jetzt weiter mit Schritt 3 in power-automate\\ERINNERUNGEN-AUS-EXPORTEN.md.")
    if any(k not in dict(TEST_FLOWS + EXPORT_FLOWS) for k, _ in flows):
        print("Einschalten erst nach dem Test in power-automate\\FLOWS-AUS-DER-FABRIK.md.")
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

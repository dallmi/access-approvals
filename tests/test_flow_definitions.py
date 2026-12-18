"""Flow definitions for the factory and the script that fills them.

Checks what the real factory rejected on 2026-12-09 (authentication property, missing
connectionReferenceName, connection references as an object), that every action a
definition refers to exists, that only the three placeholders are used, and that
prepare_flows.py turns the addresses a browser shows into site and folder.
These checks prove structure, not that Power Automate accepts every expression.
Run with: python3 tests/test_flow_definitions.py"""
import io
import json
import re
import subprocess
import sys
import tempfile
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFS = ROOT / "power-automate" / "definitions"
sys.path.insert(0, str(ROOT / "power-automate" / "scripts"))
import prepare_flows as pf  # noqa: E402

checks = []


def ok(cond, msg):
    checks.append((bool(cond), msg))


def walk_actions(actions, out):
    for name, a in actions.items():
        out[name] = a
        if a.get("type") in ("If", "Foreach"):
            walk_actions(a.get("actions", {}), out)
            walk_actions(a.get("else", {}).get("actions", {}), out)
    return out


def scopes(actions):
    """(scope dict) for every nesting level, to check runAfter within a scope."""
    yield actions
    for a in actions.values():
        if a.get("type") in ("If", "Foreach"):
            yield from scopes(a.get("actions", {}))
            yield from scopes(a.get("else", {}).get("actions", {}))


ok(subprocess.run([sys.executable, str(ROOT / "scripts" / "build_flow_definitions.py"), "--check"],
                  capture_output=True).returncode == 0, "definitions are up to date with the generator")

for path in sorted(DEFS.glob("*.json")):
    n = path.stem
    text = path.read_text()
    d = json.loads(text)
    ok(text.isascii(), f"{n}: ASCII only")
    ok(isinstance(d["connectionReferences"], list) and all(set(r) == {"id", "source"} for r in d["connectionReferences"]),
       f"{n}: connection references as a list of id/source")
    known = ({"__TEST_TO__", "__STOP_AT__"} if n == "test-mail" else
             {"__TEST_TO__", "__EXPORT_SITE__", "__EXPORT_LIBRARY__", "__EXPORT_FOLDER__", "__RUN_SCRIPT__"} if n == "test-export" else
             {"__SITE_URL__", "__FOLDER__", "__EXPORT_SITE__", "__EXPORT_LIBRARY__", "__EXPORT_FOLDER__", "__RUN_SCRIPT__", "__TEST_TO__",
              "__MODE__", "__LEAD_DAYS__", "__LOG_FILE__", "__SUFFIX__", "__TEAM_MAILBOX__", "__GAPS_TO__"} if n.startswith("rotation-exports") else {"__SITE_URL__", "__LIBRARY__", "__FOLDER__"}) | {"__LABEL_ID__", "__SEND_FROM__"}
    ok(set(re.findall(r"__[A-Z_]+__", text)) <= known, f"{n}: only known placeholders")
    defn = d["definition"]
    acts = walk_actions(defn["actions"], {})
    ops = [a for a in list(acts.values()) + list(defn["triggers"].values()) if a.get("type") in ("OpenApiConnection", "OpenApiConnectionWebhook")]
    ok(all("authentication" not in a["inputs"] for a in ops), f"{n}: no authentication property")
    ok(all(a["inputs"]["host"].get("connectionReferenceName") == a["inputs"]["host"]["apiId"].split("/")[-1] for a in ops),
       f"{n}: connectionReferenceName names the connector")
    used = {a["inputs"]["host"]["apiId"] for a in ops}
    ok(used == {r["id"] for r in d["connectionReferences"]}, f"{n}: references exactly the connectors it uses")
    refs = set(re.findall(r"(?:body|outputs)\('([^']+)'\)", text))
    ok(refs <= set(acts), f"{n}: every body()/outputs() names an action ({sorted(refs - set(acts))} missing)")
    ok(all(set(s_a.get("runAfter", {})) <= set(scope) for scope in scopes(defn["actions"]) for s_a in scope.values()),
       f"{n}: runAfter points to actions in the same scope")
    first = [k for scope in scopes(defn["actions"]) for k, v in scope.items() if not v.get("runAfter")]
    ok(len(first) == len([sc for sc in scopes(defn["actions"]) if sc]), f"{n}: exactly one first action per non-empty scope")

# identity stamp specifics (power-automate/identity-stamp-flow.md)
ev = json.loads((DEFS / "identity-stamp-events.json").read_text())
im = json.loads((DEFS / "identity-stamp-imports.json").read_text())
evt, imt = json.dumps(ev), json.dumps(im)
ok("__FOLDER__/events" in evt and "__FOLDER__/imports" in imt, "stamp flows watch events/ and imports/")
ok('"event": "@outputs(\'Event\')"' in evt and '"import": "@outputs(\'Event\')"' in imt, "stamp carries the content as an object")
ok("concat('import-'" in imt and "concat('', " in evt, "import stamps are named import-<id>.json")
ok("GetOnUpdatedFileItems" in evt and "UpdateFile" in evt, "created-or-modified trigger, update branch present")
ap = json.loads((DEFS / "approval.json").read_text())
ap_acts = walk_actions(ap["definition"]["actions"], {})
ok(ap_acts["Start_and_wait_for_an_approval"]["type"] == "OpenApiConnectionWebhook", "approval waits as a webhook action")

# weekly rotation reminder (power-automate/rotation-reminder-flow.md)
rr = json.loads((DEFS / "rotation-reminder.json").read_text())
rr_text = json.dumps(rr)
rr_acts = walk_actions(rr["definition"]["actions"], {})
rec = list(rr["definition"]["triggers"].values())[0]["recurrence"]
ok(rec["frequency"] == "Week" and rec["schedule"]["weekDays"] == ["Monday"] and rec["schedule"]["hours"] == ["8"]
   and rec["timeZone"] == "W. Europe Standard Time", "rotation reminder runs weekly, Monday 08:00 W. Europe")


def sent_files(actions_scope):
    """reminder_sent files written into events/ by CreateFile actions of one branch."""
    found = []
    for a in walk_actions(actions_scope, {}).values():
        p = a.get("inputs", {}).get("parameters", {})
        if a.get("type") == "OpenApiConnection" and a["inputs"]["host"]["operationId"] == "CreateFile" and p.get("folderPath") == "__FOLDER__/events":
            found.append(a)
    return found


def result_of(file_action, acts):
    m = re.search(r"outputs\('([^']+)'\)", file_action["inputs"]["parameters"]["body"])
    return acts[m.group(1)]["inputs"] if m else None


fresh = rr_acts["Fresh"]
held_files = sent_files(fresh["else"]["actions"])
team_files = sent_files(rr_acts["Team_mode"]["actions"])
ok(len(held_files) == 1 and len(team_files) >= 1, "rotation reminder: held and team branch each write an event file")
held_ev = result_of(held_files[0], rr_acts) if held_files else None
team_ev = result_of(team_files[0], rr_acts) if team_files else None
ok(held_ev and held_ev["type"] == "reminder_sent" and "'held'" in held_ev["payload"]["kind"] and held_ev["payload"]["reason"] == "stale-import"
   and held_ev["payload"]["group"] is None and held_ev["by"] == "Power Automate", "held branch writes reminder_sent kind held, reason stale-import")
ok(team_ev and team_ev["type"] == "reminder_sent" and "'team'" in team_ev["payload"]["kind"] and team_ev["by"] == "Power Automate",
   "team branch writes reminder_sent kind team")
ok(all(a["inputs"]["parameters"]["name"] == ap_acts["Create_result_file"]["inputs"]["parameters"]["name"] for a in held_files + team_files),
   "event files are named like the approval result file")
rec_expr = "if(empty(outputs('R')?['teamMailbox']), outputs('Digest')?['teamEmails'], outputs('R')?['teamMailbox'])"
rec_in = rr_acts["Recipients"]["inputs"]
ok(rec_expr in rec_in, "recipients fall back to teamEmails when teamMailbox is empty (stage-1 expression kept)")
ok("empty(outputs('R')?['team']?['to'])" in rec_in and rec_in.endswith(", outputs('R')?['team']?['to']))"),
   "recipients use team.to, falling back to the stage-1 expression for an older digest")
ok("equals(outputs('R')?['test'], true)" in rec_in, "in test mode team.to is used even when empty (fail closed, no fallback to real people)")
mails = [a for a in rr_acts.values() if a.get("type") == "OpenApiConnection" and a["inputs"]["host"]["operationId"] == "SendEmailV2"]
ok(len(mails) == 3, "rotation reminder: held, team and person mail")
ok(all("join(outputs('Recipients'), ';')" in rr_acts[n]["inputs"]["parameters"]["emailMessage/To"] for n in ("Send_held_mail", "Send_team_mail")),
   "held and team mail both go to the recipients (with the fallback)")
ok(rr_acts["Fresh"]["expression"] == "@and(not(empty(outputs('R')?['freshUntil'])), lessOrEquals(outputs('Today'), outputs('R')?['freshUntil']))",
   "freshness is checked against today")
ok("lessOrEquals(item()?['Days left'], outputs('R')?['leadDays'])" in rr_text and "ticks(outputs('Today'))" in rr_text,
   "days left are recomputed from nextDue and compared to leadDays")
ok(rr_acts["All"]["inputs"]["select"]["Safe"] == "@coalesce(item()?['safe'], 'No safe')",
   "accounts without a safe show 'No safe' in the mail")
ok([c["header"] for c in rr_acts["Table_due"]["inputs"]["columns"]]
   == ["Safe", "Account", "Platform", "Due", "Days left (negative = overdue)", "Status"],
   "mail table headers; days left says that negative means overdue")

# person branch and test switch
tmode = rr_acts["Team_mode"]
groups = tmode["else"]["actions"].get("Groups")
ok(groups and groups["type"] == "Foreach" and groups["foreach"] == "@coalesce(outputs('R')?['groups'], json('[]'))",
   "Team_mode No branch: Foreach over R.groups (empty for an older digest)")
ok(groups and groups["runtimeConfiguration"]["concurrency"]["repetitions"] == 1, "Groups runs one group at a time")
gm = rr_acts["Send_group_mail"]["inputs"]["parameters"]
ok(gm["emailMessage/To"] == "@{join(items('Groups')?['to'], ';')}", "person mail: To from the group")
# an empty CC list must not become '' (Send an email (V2) may reject an empty CC): a non-interpolated expression gives null
ok(gm["emailMessage/Cc"] == "@if(empty(items('Groups')?['cc']), null, join(items('Groups')?['cc'], ';'))",
   "person mail: CC from the group, null when the group has none: " + gm["emailMessage/Cc"])
ok(not gm["emailMessage/Cc"].startswith("@{"), "person mail: CC is not string interpolation (that would turn null into '')")
ok(gm["emailMessage/Subject"].startswith("@{items('Groups')?['subjectPrefix']}") and "items('Groups')?['noRecipient']" in gm["emailMessage/Subject"]
   and "Password rotations due, no person found: " in gm["emailMessage/Subject"] and "length(body('Group_due'))" in gm["emailMessage/Subject"],
   "person mail subject: test prefix, no-recipient wording, count")
ok("items('Groups')?['toName']" in gm["emailMessage/Body"] and "items('Groups')?['wouldGoTo']" in gm["emailMessage/Body"]
   and "body('Group_table')" in gm["emailMessage/Body"] and "outputs('R')?['leadDays']" in gm["emailMessage/Body"],
   "person mail body: greeting, test paragraph, lead days, table")
ok(rr_acts["Group_all"]["inputs"]["from"] == "@items('Groups')?['accounts']"
   and rr_acts["Group_all"]["inputs"]["select"]["Also reminded"] == "@join(coalesce(item()?['alsoTo'], json('[]')), ', ')",
   "Group_all takes the group's accounts and adds 'Also reminded'")
ok("coalesce(" in rr_acts["Group_all"]["inputs"]["select"]["Also reminded"], "'Also reminded' is null-safe (no-recipient accounts)")
ok("lessOrEquals(item()?['Days left'], outputs('R')?['leadDays'])" in rr_acts["Group_due"]["inputs"]["where"], "Group_due filters by lead days")
ok(set(rr_acts["Group_anything_due"]["actions"]) >= {"Group_table", "Group_keys", "Send_group_mail", "Group_result", "Create_Group_file"},
   "Group_anything_due holds table, keys, mail and the send-log event")
gev = result_of(sent_files(tmode["else"]["actions"])[0], rr_acts)
ok(gev["payload"]["kind"] == "@items('Groups')?['kind']" and gev["payload"]["group"] == "@items('Groups')?['key']"
   and gev["payload"]["to"] == "@items('Groups')?['to']" and gev["payload"]["cc"] == "@items('Groups')?['cc']"
   and gev["payload"]["itemKeys"] == "@body('Group_keys')", "person event: kind, group, to, cc, itemKeys from the group")
all_events = [a["inputs"] for a in rr_acts.values() if a["type"] == "Compose" and isinstance(a["inputs"], dict) and a["inputs"].get("type") == "reminder_sent"]
ok(len(all_events) == 3 and all(("outputs('R')?['test']" in e["payload"]["kind"]) or e["payload"]["kind"] == "@items('Groups')?['kind']" for e in all_events)
   and not any(e["payload"]["kind"] in ("team", "held") for e in all_events),
   "every reminder_sent kind comes from the test switch or the group, none is a fixed string")
ok("equals(outputs('R')?['test'], true)" in held_ev["payload"]["kind"] and "equals(outputs('R')?['test'], true)" in team_ev["payload"]["kind"],
   "test check is null-safe (equals ... true) for an older digest")
for n in ("Send_held_mail", "Send_team_mail"):
    pm = rr_acts[n]["inputs"]["parameters"]
    ok(pm["emailMessage/Subject"].startswith("@{outputs('R')?['team']?['subjectPrefix']}")
       and "outputs('R')?['team']?['wouldGoTo']" in pm["emailMessage/Body"], n + ": test prefix and 'would go to' paragraph")
ok(gm.get("emailMessage/Sensitivity") == "__LABEL_ID__", "person mail carries the sensitivity label")

# every mail carries the sensitivity label: unlabelled mails from Power Platform are rejected (2026-12-11)
all_mails = [(path.stem, a) for path in sorted(DEFS.glob("*.json"))
             for a in walk_actions(json.loads(path.read_text())["definition"]["actions"], {}).values()
             if a.get("type") == "OpenApiConnection" and a["inputs"]["host"]["operationId"] == "SendEmailV2"]
ok(len(all_mails) == 11 and all(a["inputs"]["parameters"].get("emailMessage/Sensitivity") == "__LABEL_ID__" for _, a in all_mails),
   "every mail (reminder, held, team, per person, escalation, by hand, from exports, both tests) carries the sensitivity label")
# optional sender: the test flow and the three rotation flows, not the weekday reminder
ok(sorted(n for n, a in all_mails if a["inputs"]["parameters"].get("emailMessage/From") == "__SEND_FROM__")
   == ["rotation-escalation", "rotation-exports", "rotation-exports-monday", "rotation-reminder", "rotation-reminder", "rotation-reminder", "rotation-reminder-now", "test-mail"]
   and not any("emailMessage/From" in a["inputs"]["parameters"] for n, a in all_mails if n in ("reminder", "test-export")),
   "sender placeholder in every mail of the test and rotation flows, not in the weekday reminder")
ok(all(a["inputs"]["parameters"].get("emailMessage/Importance") == "Normal" for _, a in all_mails),
   "every mail is sent with Normal importance (the connector's default was Low)")
ok(all("@{body('Table_" not in a["inputs"]["parameters"]["emailMessage/Body"]
       and "<td style=" in a["inputs"]["parameters"]["emailMessage/Body"] for n, a in all_mails if n != "test-export" and not n.startswith("rotation-exports")),  # those tables come from the script
   "every table in a mail is styled (rules, padding)")

# throwaway test flow (power-automate/TEST-ERINNERUNG.md): schedule + Outlook + the same due branch
tm = json.loads((DEFS / "test-mail.json").read_text())
tm_text = json.dumps(tm)
tm_acts = walk_actions(tm["definition"]["actions"], {})
tm_rec = list(tm["definition"]["triggers"].values())[0]
ok(tm_rec["type"] == "Recurrence" and tm_rec["recurrence"] == {"frequency": "Minute", "interval": 5}, "test mail runs every 5 minutes")
ok([r["id"].split("/")[-1] for r in tm["connectionReferences"]] == ["shared_office365"] and "sharepoint" not in tm_text.lower(),
   "test mail needs only the Outlook connection, no SharePoint")
ok(tm_acts["Before_stop_time"]["expression"] == "@less(ticks(utcNow()), ticks('__STOP_AT__'))"
   and list(tm["definition"]["actions"]) == ["Before_stop_time"] and tm_acts["Before_stop_time"]["else"]["actions"] == {},
   "test mail sends nothing after the stop time")
ok(all(tm_acts[k]["inputs"] == rr_acts[k]["inputs"] for k in ("All", "Due", "Table_due", "DueKeys"))
   and tm_acts["Anything_due"]["expression"] == rr_acts["Anything_due"]["expression"],
   "test mail uses the rotation reminder's due branch unchanged")
tm_mail = tm_acts["Send_test_mail"]["inputs"]["parameters"]
ok(tm_mail["emailMessage/To"] == "__TEST_TO__" and tm_mail["emailMessage/Subject"].startswith("[TEST] ")
   and set(tm_mail) == set(mails[0]["inputs"]["parameters"]), "test mail goes to the tester, same Outlook fields as the real mail")
demo = tm_acts["R"]["inputs"]
offsets = [None if a["nextDue"] is None else int(re.search(r"addDays\(utcNow\(\), (-?\d+),", a["nextDue"]).group(1))
           for a in demo["accounts"]]
ok(len([o for o in offsets if o is not None and o <= demo["leadDays"]]) == 3 and "Expected: 3 rows" in tm_text,
   "demo data: exactly 3 of 5 accounts are due (boundary 30 in, 31 out, no date out), as the mail says")
ok(any(a["safe"] is None for a in demo["accounts"]) and all(a["account"].startswith("demo_") for a in demo["accounts"]),
   "demo data only, one account without a safe")

# the factory's filter (copy file) must compare connector ids with their closing quote:
# shared_office365 is the start of shared_office365users (real failure, 2026-12-09)
flt = (ROOT / "diagnostics/automation/flows/COPY-7-filter-one-per-connector-v2.txt").read_text()
ok(flt.count("concat(item()?['properties']?['apiId'], '\"')") == 2, "filter compares connector ids with the closing quote")

# filling and address parsing
host = "https://contoso.sharepoint.com"
cases = [
    (host + "/:f:/r/teams/Comms-POC/Shared%20Documents/AI%20Factory/Desk?csf=1&web=1&e=abc",
     {"site": host + "/teams/Comms-POC", "folder": "/Shared Documents/AI Factory/Desk"}),
    (host + "/teams/Comms-POC/Shared%20Documents/Forms/AllItems.aspx?id=%2Fteams%2FComms%2DPOC%2FShared%20Documents%2FA%2FB&viewid=x",
     {"site": host + "/teams/Comms-POC", "folder": "/Shared Documents/A/B"}),
    (host + "/sites/X/Shared%20Documents/A", {"site": host + "/sites/X", "folder": "/Shared Documents/A"}),
    (host + "/teams/X/Shared%20Documents/Forms/AllItems.aspx", None),
    (host + "/:f:/s/X/EaBc?e=1", None),
    (host + "/teams/X", None),
    ("https://example.org/teams/X/Docs/A", None),
]
for raw, want in cases:
    ok(pf.parse_folder_address(raw) == want, "folder address " + raw.split(".com", 1)[-1][:45])

LABEL = "0a1b2c3d-0000-4000-8000-00000000abcd"
vals = pf.values_for({"site": host + "/teams/X", "folder": '/Shared Documents/A "q"/B', "library": "Dokumente"})
vals["__LABEL_ID__"] = LABEL
vals["__SEND_FROM__"] = "shared@example.org"
for path in sorted(DEFS.glob("*.json")):
    if path.stem in ("test-mail", "test-export") or path.stem.startswith("rotation-exports"):  # test_rotation_exports.py
        continue
    d = pf.fill(path.read_text(), vals)
    t = json.dumps(d)
    ok("__" not in t.replace("__ORG__", ""), f"{path.stem}: filled completely")
    blank = json.dumps(pf.fill(path.read_text(), dict(vals, __SEND_FROM__="")))
    ok("emailMessage/From" not in blank and blank.count("emailMessage/To") == t.count("emailMessage/To")
       and t.count("shared@example.org") == t.count("emailMessage/From"), f"{path.stem}: no sender, no From field; everything else stays")
    ok('/Shared Documents/A \\"q\\"/B' in t, f"{path.stem}: quotes in a folder name stay valid JSON")
import datetime as dt  # noqa: E402
tv = pf.test_values("tester@example.org", dt.datetime(2026, 12, 11, 14, 7, 33, tzinfo=dt.timezone.utc))
ok(tv == {"__TEST_TO__": "tester@example.org", "__STOP_AT__": "2026-12-11T17:07:00Z"}, "test flow stops 3 hours after preparing")
t = json.dumps(pf.fill((DEFS / "test-mail.json").read_text(), dict(tv, __LABEL_ID__=LABEL, __SEND_FROM__="")))
ok("__" not in t and "tester@example.org" in t and "ticks('2026-12-11T17:07:00Z')" in t, "test-mail: filled completely")

for raw, want in [("https://c.sharepoint.com/teams/X/_layouts/15/listedit.aspx?List=%7B1A2B3C4D-0000-4000-8000-1234567890AB%7D", "1a2b3c4d-0000-4000-8000-1234567890ab"),
                  ("{1a2b3c4d-0000-4000-8000-1234567890ab}", "1a2b3c4d-0000-4000-8000-1234567890ab"), ("1a2b3c4d-0000-4000-8000-1234567890ab", "1a2b3c4d-0000-4000-8000-1234567890ab"), ("Dokumente", None),
                  ("https://c.sharepoint.com/teams/X/Shared%20Documents/Forms/AllItems.aspx", None)]:
    ok(pf.library_id(raw) == want, "library id from " + raw[-30:])

# a saved library name from the first version is not reused: it was not found
with tempfile.TemporaryDirectory() as d:
    Path(d, "_diagnostics").mkdir()
    Path(d, "_diagnostics", "automation.local.json").write_text(json.dumps(
        {"flows": {"site": host + "/teams/X", "folder": "/Shared Documents/Desk", "library": "Dokumente"}}))
    asked = []
    seq = iter([host + "/teams/X/Shared%20Documents/Desk", "1a2b3c4d-0000-4000-8000-1234567890ab"])
    pf.ask = lambda prompt: asked.append(prompt) or next(seq)
    with redirect_stdout(io.StringIO()):
        s2 = pf.get_settings(Path(d, "_diagnostics", "automation.local.json"))
    ok(s2["library"] == "1a2b3c4d-0000-4000-8000-1234567890ab" and not any("Weiter damit" in a for a in asked), "old saved library name is asked again")

# the script end to end, with answers and clipboard replaced
with tempfile.TemporaryDirectory() as d:
    answers = iter([host + "/:f:/r/teams/X/Shared%20Documents/Desk?e=1",
                    "Dokumente",  # a name is refused: the id is needed
                    host + "/teams/X/_layouts/15/listedit.aspx?List=%7B1A2B3C4D-0000-4000-8000-1234567890AB%7D",
                    "no id here", '"emailMessage/Sensitivity": "0A1B2C3D-0000-4000-8000-00000000ABCD",',
                    "",  # no sender: as before
                    "", "w", "", "", "", ""])
    clips = []
    pf.ask = lambda prompt: next(answers)
    pf.clipboard_set = lambda text: clips.append(text) or True
    with redirect_stdout(io.StringIO()):
        code = pf.main([], root=d)
    saved = json.loads(Path(d, "_diagnostics", "automation.local.json").read_text())
    ok(code == 0 and len(clips) == 6, "five flows on the clipboard, one of them twice ('w')")
    ok(saved["flows"] == {"site": host + "/teams/X", "folder": "/Shared Documents/Desk", "library": "1a2b3c4d-0000-4000-8000-1234567890ab"},
       "settings kept on the machine")
    ok(saved["sensitivity_label"] == LABEL and LABEL in clips[-1] and sum(LABEL in c for c in clips) == 2,
       "label id read from a pasted code line, kept on the machine, filled into the mail flows")
    ok(saved["mail_from"] == "" and not any("emailMessage/From" in c for c in clips), "no sender given: no From field in any flow")
    ok(all("__" not in c for c in clips) and json.loads(clips[0])["displayName"].endswith("events"), "clipboard holds filled JSON")
    ok(len(list(Path(d, "_diagnostics", "flows").glob("*.json"))) == 5, "filled copies written to _diagnostics/flows")
    answers2 = iter(["", ""])  # second run: keep saved settings, one flow (approval sends no mail: no label question)
    pf.ask = lambda prompt: next(answers2)
    clips.clear()
    with redirect_stdout(io.StringIO()):
        pf.main(["approval"], root=d)
    ok(len(clips) == 1 and "Approval Desk - approval" in clips[0], "single flow by name, saved settings reused")

# the test flow by name: asks for an address, not for SharePoint; never part of "all flows"
with tempfile.TemporaryDirectory() as d:
    asked, clips = [], []
    seq = iter(["not an address", "tester@example.org", LABEL, "a@example.org;b@example.org", "shared@example.org", ""])
    pf.ask = lambda prompt: asked.append(prompt) or next(seq)
    pf.clipboard_set = lambda text: clips.append(text) or True
    with redirect_stdout(io.StringIO()):
        code = pf.main(["test-mail"], root=d, now=dt.datetime(2026, 12, 11, 9, 0, tzinfo=dt.timezone.utc))
    saved = json.loads(Path(d, "_diagnostics", "automation.local.json").read_text())
    ok(code == 0 and len(clips) == 1 and json.loads(clips[0])["displayName"].startswith("ZZ Test")
       and "tester@example.org" in clips[0] and "2026-12-11T12:00:00Z" in clips[0], "test flow by name, filled with address and stop time")
    ok(not any("Adresse hier" in a for a in asked) and saved == {"test_email": "tester@example.org", "sensitivity_label": LABEL, "mail_from": "shared@example.org"},
       "test flow asks no SharePoint address; the address stays on the machine")
    ok('"emailMessage/From":"shared@example.org"' in clips[0], "sender filled in; two addresses are refused")
    seq = iter(["", "", "", ""])
    clips.clear()
    with redirect_stdout(io.StringIO()):
        pf.main(["test-mail"], root=d)
    ok(len(clips) == 1 and "shared@example.org" in clips[0], "saved test address and sender reused")
ok(not {"test-mail", "test-export"} & set(dict(pf.FLOWS)), "the test flows are not among all flows")

# test: read a new export. The script and the library come from the code view of an action picked by hand
XL = "/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness"
def code_view(op="RunScriptProd", api=XL, **params):
    return json.dumps({"type": "OpenApiConnection", "inputs": {"host": {"apiId": api, "connection": "x", "operationId": op}, "parameters": params}}, indent=2)
picked = dict(source="sites/contoso.sharepoint.com,1,2", drive="b!drive", file="01PROBE", scriptId="ms-officescript%3A%2F%2Fx")
run_, why = pf.parse_run_script("\ufeff" + code_view(**picked))
ok(why == "" and run_ == {"operation": "RunScriptProd", "parameters": {k: picked[k] for k in ("source", "drive", "scriptId")}}, "run script read from the code view, without the probe's own file")
for raw, word in [("nonsense", "Codeansicht"), (code_view(op="GetItems", **picked), "falsche Aktion"), (code_view(**dict(picked, scriptId="")), "scriptId"),
                  (code_view(**dict(picked, source="me")), "OneDrive"), (code_view(op="RunScriptProdV2", **picked), "scriptSource")]:
    got, why = pf.parse_run_script(raw)
    ok(got is None and word in why, "run script refused: " + word)
with tempfile.TemporaryDirectory() as d:
    clips, views = [], iter(["not a code view", code_view(**picked)])
    seq = iter([host + "/teams/X/Shared%20Documents/Exports", "1a2b3c4d-0000-4000-8000-1234567890ab", "", "", "tester@example.org", LABEL, ""])
    pf.ask = lambda prompt: next(seq)
    pf.clipboard_get = lambda: next(views)
    pf.clipboard_set = lambda text: clips.append(text) or True
    with redirect_stdout(io.StringIO()) as printed:
        code = pf.main(["test-export"], root=d)
    te = json.loads(clips[0])
    tacts = walk_actions(te["definition"]["actions"], {})
    rd = tacts["Read_export"]["inputs"]
    ok(code == 0 and "__" not in clips[0] and rd["host"]["operationId"] == "RunScriptProd"
       and {k: v for k, v in rd["parameters"].items() if not k.startswith("ScriptParameters/")} == dict(run_["parameters"], file="@triggerOutputs()?['body/{Identifier}']")
       and rd["parameters"]["ScriptParameters/mode"] == "check", "test-export: picked script, file from the trigger")
    trig = list(te["definition"]["triggers"].values())[0]["inputs"]
    ok(trig["host"]["operationId"] == "GetOnNewFileItems" and trig["parameters"] == {"dataset": host + "/teams/X", "table": "1a2b3c4d-0000-4000-8000-1234567890ab",
       "folderPath": "/Shared Documents/Exports"}, "test-export: starts on new files of the exports folder only")
    ok(tacts["Send_error_mail"]["runAfter"] == {"Read_export": ["Failed", "TimedOut"]} and tacts["Send_result_mail"]["runAfter"] == {"Read_export": ["Succeeded"]}, "test-export: one mail either way")
    ok({a["inputs"]["parameters"]["emailMessage/To"] for k, a in tacts.items() if k.startswith("Send_")} == {"tester@example.org"}, "test-export mails the tester only")
    ok("Stunden ab jetzt" not in printed.getvalue() and "flows" not in json.loads(Path(d, "_diagnostics", "automation.local.json").read_text()), "test-export asks nothing about the tool's data folder")

# escalation of overdue rotations and the reminder by hand (asked for in the tool)
def event_files(actions_scope):
    """CreateFile actions into events/ of a whole definition (some Compose actions hold a plain string)."""
    return [a for a in walk_actions(actions_scope, {}).values()
            if a.get("type") == "OpenApiConnection" and a["inputs"]["host"]["operationId"] == "CreateFile"
            and a["inputs"]["parameters"].get("folderPath") == "__FOLDER__/events"]


esc = json.loads((DEFS / "rotation-escalation.json").read_text())
esc_acts = walk_actions(esc["definition"]["actions"], {})
erec = list(esc["definition"]["triggers"].values())[0]["recurrence"]
ok(erec["frequency"] == "Week" and erec["schedule"]["weekDays"] == ["Monday"] and erec["schedule"]["hours"] == ["8"]
   and erec["schedule"]["minutes"] == [30], "escalation runs weekly, Monday 08:30, after the reminder")
gate = esc_acts["On_and_fresh"]["expression"]
ok("rotationEscalation" in json.dumps(esc_acts["E"]) and "?['on'], true)" in gate and "freshUntil" in gate
   and esc_acts["On_and_fresh"]["else"]["actions"] == {}, "escalation sends only when switched on and the exports are fresh")
ok(esc_acts["Escalations"]["foreach"] == "@coalesce(outputs('E')?['groups'], json('[]'))"
   and esc_acts["Escalations"]["runtimeConfiguration"]["concurrency"]["repetitions"] == 1, "one escalation group after the other")
ok(esc_acts["Esc_due"]["inputs"]["where"] == "@lessOrEquals(item()?['Days left'], items('Escalations')?['maxDaysLeft'])"
   and "ticks(outputs('Today'))" in esc_acts["Esc_all"]["inputs"]["select"]["Days left"], "the level is decided on the day of the run, from the due date")
em = esc_acts["Send_escalation_mail"]["inputs"]["parameters"]
ok(em["emailMessage/To"] == "@{join(items('Escalations')?['to'], ';')}" and em["emailMessage/Cc"].startswith("@if(empty(items('Escalations')?['cc']), null")
   and em["emailMessage/Importance"] == "Normal" and "emailMessage/Sensitivity" in em and "border-collapse" in em["emailMessage/Body"], "escalation mail: recipients from the group, label, styled table")
efile = event_files(esc["definition"]["actions"])
eres = result_of(efile[0], esc_acts) if len(efile) == 1 else None
ok(eres and eres["type"] == "reminder_sent" and eres["payload"]["kind"] == "@items('Escalations')?['kind']" and eres["payload"]["level"] == "@items('Escalations')?['level']"
   and eres["payload"]["itemKeys"] == "@body('Esc_keys')", "escalation writes one reminder_sent with kind and level")

now_ = json.loads((DEFS / "rotation-reminder-now.json").read_text())
now_acts = walk_actions(now_["definition"]["actions"], {})
ntr = list(now_["definition"]["triggers"].values())[0]
ok(ntr["inputs"]["parameters"]["folderPath"] == "__FOLDER__/events" and ntr["inputs"]["host"]["operationId"] == "GetOnNewFileItems", "reminder by hand starts on a new file in events/")
ok(now_acts["Is_reminder_request"]["expression"] == {"and": [{"equals": ["@outputs('Event')?['type']", "reminder_requested"]}]}
   and now_acts["Is_reminder_request"]["else"]["actions"] == {}, "any other event ends the run")
nm = now_acts["Send_now_mail"]["inputs"]["parameters"]
ok(nm["emailMessage/To"] == "@{join(outputs('Event')?['payload']?['to'], ';')}" and "'&lt;'" in nm["emailMessage/Body"] and "payload']?['note']" in nm["emailMessage/Body"]
   and nm["emailMessage/Subject"].startswith("@{if(equals(outputs('Event')?['payload']?['test'], true), '[TEST] ', '')}"), "reminder by hand: recipients and note from the event, the note HTML-escaped, [TEST] in test mode")
nfile = event_files(now_["definition"]["actions"])
nres = result_of(nfile[0], now_acts) if len(nfile) == 1 else None
ok(nres and nres["type"] == "reminder_sent" and nres["payload"]["kind"] == "@if(equals(outputs('Event')?['payload']?['test'], true), 'test', 'manual')"
   and nres["payload"]["requestEventId"] == "@{outputs('Event')?['id']}", "reminder by hand writes reminder_sent naming the request")
for name, d in (("rotation-escalation", esc), ("rotation-reminder-now", now_)):
    acts = walk_actions(d["definition"]["actions"], {})
    refs = set(re.findall(r"(?:outputs|body)\('([^']+)'\)", json.dumps(d["definition"]["actions"])))
    ok(refs <= set(acts), f"{name}: every action referred to exists: {sorted(refs - set(acts))}")
    ok(set(re.findall(r"__[A-Z_]+__", json.dumps(d))) <= {"__SITE_URL__", "__FOLDER__", "__LIBRARY__", "__LABEL_ID__", "__SEND_FROM__"}, f"{name}: only the known placeholders")
ok(not ({"rotation-escalation", "rotation-reminder-now"} & set(dict(pf.FLOWS))) and {"rotation-escalation", "rotation-reminder-now"} <= set(dict(pf.EXTRA_FLOWS)),
   "escalation and reminder by hand are prepared by name only")

fails = 0
for good, msg in checks:
    print(("ok   " if good else "FAIL ") + msg)
    fails += not good
sys.exit(1 if fails else 0)

"""The reminders straight from the exports folder, end to end: the definition as prepare_flows.py fills it,
run in a simulator with the real Office Script and stand-ins for SharePoint, Excel and Outlook.
Not proven here: that Power Automate accepts the definition. Invented data only.
Run with: python3 tests/test_rotation_exports.py"""
import base64
import contextlib
import copy
import io
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "power-automate" / "scripts"), str(ROOT / "tests")]
import prepare_flows as pf  # noqa: E402
from flow_simulator import ConnectorError, Simulator, Terminated  # noqa: E402

SITE, LIB = "https://contoso.sharepoint.com/teams/X", "1a2b3c4d-0000-4000-8000-1234567890ab"
TEAM, TESTER, GAPS = "team@example.org", "tester@example.org", "gaps@example.org"
NOW = datetime(2026, 12, 21, 7, 0, 5, tzinfo=timezone.utc)
TODAY = date(2026, 12, 21)


def serial(day):
    return (day - date(1899, 12, 30)).days


def inn(days):
    return TODAY + timedelta(days=days)


def vault(accounts, written=TODAY, notes=()):
    """accounts: (safe, user, days until due)"""
    head = ["SAFE", "NAME (Click to open in CyberArk)", "ADDRESS", "USERNAME", "Team", "Deleted", "RotationTargetDate", "DaysUntilRotationDue"]
    rows = [[s, "Wallet-" + u, "linkedin.com", u, "Social Media", False, serial(inn(d)) if d is not None else "",
             (inn(d) - written).days if d is not None else ""] for s, u, d in accounts]
    return [head] + rows + [[n] + [""] * 7 for n in ("Total", "Applied filters:\nResolvedTeam is Social Media") + tuple(notes)]


def rights(holders):
    """holders: (right, person, status, update day) or with a fifth value: days until VALIDTO"""
    head = ["Identity GPN", "First Name", "Email Address", "AccessRightName", "VALIDFROM", "VALIDTO", "Status", "UpdateDate"]
    rows = [["0000" + h[1], h[1].title(), h[1] + "@Example.org", h[0], serial(inn(-99)), serial(inn(h[4])) if len(h) > 4 else 2958465,
             h[2], serial(inn(h[3])) + 0.5] for h in holders]
    return [head] + rows + [["Applied filters:\nIsRowLatest is 1"] + [""] * 7]


VAULT = vault([("SM-00345678-OZM", "Profile One", 20), ("SM-A_B-OZM", "Brand, <b>", -2), ("SM-A_B-OZM", "Later", 37), ("SM-LOST-OZM", "Orphan", 5)])
RIGHTS = rights([("00345678_PWADM", "ann", "Active", -5), ("00345678_PWADM", "bob", "Active", -5), ("A_B_PWADM", "ann", "Active", -5),
                 ("A_B_PWADM", "cas", "Active", -9), ("A_B_PWADM", "cas", "Rejected", -1), ("A_B_PWADM", "dan", "Obsolete", -9),
                 ("A_B_PWADM", "dan", "Active", -1), ("A_B_PWADM", "dan", "Active", -2), ("A_B_PWADM", "eve", "Active", -2, -1), ("MM_PWADMIN", "fay", "Active", -1)])


class Tenant:
    def __init__(self, files):
        """files: name -> (cells or None when locked, created)"""
        self.files, self.stored, self.mails = files, {}, []
        self.broken_mailboxes, self.find_status = set(), 404
        self.before_write = None

    def __call__(self, op, p):
        if op == "GetFileItems":
            assert (p["dataset"], p["table"], p["folderPath"], p["$orderby"]) == (SITE, LIB, "/Shared Documents/Exports", "Created desc")
            return {"value": [{"{FilenameWithExtension}": n, "{Identifier}": "id:" + n, "Created": c}
                              for n, (_, c) in sorted(self.files.items(), key=lambda f: f[1][1], reverse=True)][:p["$top"]]}
        if op == "RunScriptProd":
            assert (p["source"], p["drive"], p["scriptId"]) == ("groups/1", "b!d", "ms-officescript%3A%2F%2Fx")
            cells = self.files[p["file"][3:]][0]
            if cells is None:
                raise ConnectorError(423)
            args = [p["ScriptParameters/" + k] for k in ("mode", "today", "reports", "log", "settings")]
            assert all(isinstance(a, str) for a in args)
            out = json.loads(subprocess.run(["node", "--no-warnings", str(ROOT / "tests" / "export_script_runner.mjs")], input=json.dumps({"cells": cells, "args": args}),
                                            capture_output=True, text=True, check=True).stdout)
            if "error" in out:
                raise ConnectorError(out["error"])
            return {"result": out["result"]}
        if op == "SendEmailV2":
            if p["emailMessage/To"] in self.broken_mailboxes:
                raise ConnectorError(400)
            self.mails.append({k.split("/")[1]: v for k, v in p.items()})
            return {}
        if op == "GetFileMetadataByPath":
            if self.find_status != 404 or p["path"] not in self.stored:
                raise ConnectorError(self.find_status)
            return {"Id": p["path"]}
        if op == "GetFileContent":
            return {"$content": base64.b64encode(self.stored[p["id"]].encode()).decode()}
        if op in ("UpdateFile", "CreateFile"):
            path = p.get("id") or p["folderPath"] + "/" + p["name"]
            assert (path in self.stored) == (op == "UpdateFile"), op
            self.stored[path] = p["body"]
            return {}
        raise AssertionError(op)

    def log(self):
        logs = [json.loads(v) for k, v in self.stored.items() if "password-reminder-log" in k]
        return logs[0] if logs else None

    def admins(self):
        return json.loads(self.stored["/Shared Documents/Desk/state/access-admins.json"])


def definition(key="rotation-exports", live=False, sender="", gaps=""):
    values = {"__SITE_URL__": SITE, "__FOLDER__": "/Shared Documents/Desk", "__LIBRARY__": LIB, "__EXPORT_SITE__": SITE, "__EXPORT_LIBRARY__": LIB,
              "__EXPORT_FOLDER__": "/Shared Documents/Exports", "__LABEL_ID__": "label", "__SEND_FROM__": sender, "__TEAM_MAILBOX__": TEAM,
              "__TEST_TO__": "" if live else TESTER, "__GAPS_TO__": gaps, **pf.mode_values(live),
              "__RUN_SCRIPT__": {"operation": "RunScriptProd", "parameters": {"source": "groups/1", "drive": "b!d", "scriptId": "ms-officescript%3A%2F%2Fx"}}}
    return pf.fill((pf.DEFINITIONS / f"{key}.json").read_text(), values)


def files(v=VAULT, r=RIGHTS):
    return {"v.xlsx": (v, "2026-12-21T06:00:00Z"), "r.xlsx": (r, "2026-12-21T06:01:00Z"), "notes.docx": (None, "2026-12-21T06:02:00Z")}


def run(tenant, live=True, now=NOW, key="rotation-exports", trigger=None, gaps=""):
    Simulator(definition(key, live, gaps=gaps), tenant, now, trigger).run()
    return tenant


class Live(unittest.TestCase):
    def test_one_mail_per_person_with_all_their_accounts(self):
        t = run(Tenant(files()))
        self.assertEqual([(m["To"], m["Cc"]) for m in t.mails], [("ann@example.org", TEAM), ("bob@example.org", TEAM), ("dan@example.org", TEAM), (TEAM, None)])
        ann = t.mails[0]
        self.assertEqual(ann["Subject"], "Overdue: change the password of 2 social media accounts")
        self.assertIn("Hello Ann,", ann["Body"])
        self.assertIn("Brand, &lt;b&gt;", ann["Body"])
        self.assertLess(ann["Body"].index("overdue by 2 days"), ann["Body"].index("2027-01-10"))
        self.assertNotIn("Later", ann["Body"])
        self.assertNotIn("Test", ann["Body"])
        self.assertIn("based on the CyberArk export of 21 Dec 2026", ann["Body"])  # a change since then may not show yet
        self.assertIn("please disregard this message", ann["Body"])
        self.assertIn("4 weeks, 2 weeks and 1 week before the due date", ann["Body"])
        self.assertIn("Orphan", t.mails[3]["Body"])
        self.assertTrue(all(m["Sensitivity"] == "label" and m["Importance"] == "Normal" and "From" not in m for m in t.mails))

    def test_newest_row_decides_who_is_an_admin(self):
        t = run(Tenant(files()))
        told = {m["To"] for m in t.mails}
        self.assertNotIn("cas@example.org", told)  # a newer row says Rejected
        self.assertNotIn("eve@example.org", told)  # validity ended
        self.assertNotIn("fay@example.org", told)  # another entitlement
        self.assertEqual([m["To"] for m in t.mails].count("dan@example.org"), 1)  # two active rows, one mail

    def test_once_per_stage_friday_before_a_weekend_then_weekly_overdue(self):
        t = run(Tenant(files()))  # Mon 21 Dec: Profile One (due Sun 10 Jan) at the 4-week stage, Brand overdue, Orphan to the team
        t.mails.clear()
        for d in (1, 2, 3):  # Tue to Thu: nothing new
            run(t, now=NOW + timedelta(days=d))
        self.assertEqual(t.mails, [])
        run(t, now=NOW + timedelta(days=4))  # 2 weeks before Sun 10 Jan is Sun 27 Dec: the Friday before, 25 Dec
        self.assertEqual(sorted(m["To"] for m in t.mails), ["ann@example.org", "bob@example.org"])
        ann = [m for m in t.mails if m["To"] == "ann@example.org"][0]["Body"]
        self.assertIn("Profile One", ann)
        self.assertNotIn("Brand", ann)  # overdue: weekly, the last mail was 4 days ago
        t.mails.clear()
        run(t, now=NOW + timedelta(days=7))  # Mon 28 Dec: overdue a week again; Profile One waits for its 1-week stage (Fri 1 Jan)
        self.assertEqual(sorted(m["To"] for m in t.mails), ["ann@example.org", "dan@example.org", TEAM])
        self.assertNotIn("Profile One", [m for m in t.mails if m["To"] == "ann@example.org"][0]["Body"])
        t.mails.clear()
        run(t, now=NOW + timedelta(days=11))  # Fri 1 Jan: Profile One's 1-week stage, and Later (due Wed 27 Jan) reached 4 weeks
        self.assertEqual(sorted(m["To"] for m in t.mails), ["ann@example.org", "bob@example.org", "dan@example.org"])
        self.assertNotIn("Profile One", [m for m in t.mails if m["To"] == "dan@example.org"][0]["Body"])
        t.mails.clear()
        changed = vault([("SM-00345678-OZM", "Profile One", 180), ("SM-A_B-OZM", "Brand, <b>", 180)])
        t.files["v2.xlsx"] = (changed, "2026-12-30T06:00:00Z")
        run(t, now=NOW + timedelta(days=14))
        self.assertEqual(t.mails, [])

    def test_an_account_seen_late_gets_one_mail_then_the_next_stage(self):
        late = vault([("SM-00345678-OZM", "Profile One", 10)])  # due Thu 31 Dec: the 4- and 2-week stages have passed
        t = run(Tenant(files(v=late)))
        self.assertEqual(sorted(m["To"] for m in t.mails), ["ann@example.org", "bob@example.org"])
        self.assertEqual([a["stage"] for a in t.log()[0]["entries"][0]["accounts"]], ["14"])
        t.mails.clear()
        run(t, now=NOW + timedelta(days=2))
        self.assertEqual(t.mails, [])
        run(t, now=NOW + timedelta(days=3))  # Thu 24 Dec: 1 week before
        self.assertEqual(sorted(m["To"] for m in t.mails), ["ann@example.org", "bob@example.org"])

    def test_new_admin_is_told_at_the_next_run(self):
        t = run(Tenant(files()))
        t.mails.clear()
        more = copy.deepcopy(RIGHTS)
        more.insert(1, ["00009", "Gil", "gil@example.org", "00345678_PWADM", serial(TODAY), 2958465, "Active", serial(TODAY)])
        t.files["r2.xlsx"] = (more, "2026-12-22T06:00:00Z")
        run(t, now=NOW + timedelta(days=2))
        self.assertEqual([m["To"] for m in t.mails], ["gil@example.org"])

    def test_failed_mail_turns_the_run_red_and_is_tried_again(self):
        t = Tenant(files())
        t.broken_mailboxes = {"bob@example.org"}
        with self.assertRaisesRegex(Terminated, "NotAllSent"):
            run(t)
        self.assertEqual(len(t.mails), 3)
        self.assertEqual(len(t.log()), 3)
        t.mails.clear()
        t.broken_mailboxes = set()
        run(t, now=NOW + timedelta(days=1))
        self.assertEqual([m["To"] for m in t.mails], ["bob@example.org"])
        self.assertEqual(len(t.log()), 4)

    def test_log_holds_who_got_what_and_when(self):
        entry = run(Tenant(files())).log()[1]
        self.assertEqual(entry, {"kind": "reminder", "at": entry["at"], "entries": [{"to": "bob@example.org", "cc": TEAM,
                         "accounts": [{"key": "SM-00345678-OZM/Wallet-Profile One", "due": "2027-01-10", "safe": "SM-00345678-OZM", "account": "Profile One", "stage": "28"}]}],
                         "stages": [28, 14, 7]})
        self.assertTrue(entry["at"].startswith("2026-12-21T07:00:05"))

    def test_the_tool_learns_who_each_account_goes_to(self):
        t = run(Tenant(files()))
        roster = t.admins()
        self.assertEqual((roster["asOf"], roster["at"], len(roster["accounts"])), ("2026-12-21", "2026-12-21", 4))
        one = [a for a in roster["accounts"] if a["account"] == "Profile One"][0]
        self.assertEqual((one["safe"], [x["email"] for x in one["admins"]]), ("SM-00345678-OZM", ["ann@example.org", "bob@example.org"]))
        self.assertEqual([a["admins"] for a in roster["accounts"] if a["account"] == "Orphan"], [[]])
        t.mails.clear()
        run(t, now=NOW + timedelta(days=1))  # a run that sends nothing still brings the list up to date
        self.assertEqual((t.mails, t.admins()["at"]), ([], "2026-12-22"))

    def test_a_held_run_leaves_the_list_alone(self):
        t = run(Tenant(files()))
        t.files = {"v.xlsx": t.files["v.xlsx"]}
        run(t, now=NOW + timedelta(days=1))
        self.assertEqual(t.admins()["at"], "2026-12-21")

    def test_unreadable_log_sends_nothing(self):
        t = Tenant(files())
        t.find_status = 500
        with self.assertRaisesRegex(Terminated, "LogUnreadable"):
            run(t)
        self.assertEqual(t.mails, [])


class Hold(unittest.TestCase):
    def held(self, content, reason, now=NOW):
        t = run(Tenant(content), now=now)
        self.assertEqual([m["To"] for m in t.mails], [TEAM], reason)
        self.assertIn("on hold", t.mails[0]["Subject"])
        self.assertIn(reason, t.mails[0]["Body"])
        self.assertEqual(t.log()[0]["entries"], [])

    def test_reasons(self):
        both = files()
        self.held({"v.xlsx": both["v.xlsx"]}, "No entitlements export")
        self.held({"r.xlsx": both["r.xlsx"]}, "No CyberArk export")
        self.held({**both, "v2.xlsx": (None, "2026-12-21T06:30:00Z")}, "could not be read")
        self.held(files(v=vault([("SM-A_B-OZM", "x", 5)], notes=("Some data may have been omitted.",))), "INCOMPLETE")
        self.held(files(v=vault([("SM-A_B-OZM", "x", 5)], written=inn(-15))), "15 days old")  # an old export, uploaded today
        self.held(both, "15 days old", now=NOW + timedelta(days=15))
        self.held(files(r=rights([("OTHER_PWADM", "ann", "Active", -1)])), "Only 0 of 4 accounts")

    def test_locked_old_file_does_not_matter(self):
        t = run(Tenant({**files(), "old.xlsx": (None, "2026-12-01T06:00:00Z")}))
        self.assertEqual(len(t.mails), 4)

    def test_empty_folder_turns_the_run_red(self):
        with self.assertRaisesRegex(Terminated, "NoExport"):
            run(Tenant({}))


class TestMode(unittest.TestCase):
    def test_everything_goes_to_the_tester(self):
        t = run(Tenant(files()), live=False)
        self.assertEqual({(m["To"], m["Cc"]) for m in t.mails}, {(TESTER, None)})
        self.assertTrue(all(m["Subject"].startswith("[TEST] ") for m in t.mails))
        self.assertEqual(t.mails[0]["Subject"], "[TEST] Password reminders: 4 would go out now")
        self.assertEqual(len(t.mails), 5)
        for name in ("2: ann@example.org, dan@example.org", "Later", "2027-01-27", "Days left", TEAM + " (team)", "v.xlsx, r.xlsx", "Would go to now"):
            self.assertIn(name, t.mails[0]["Body"])
        self.assertIn("Would go to: ann@example.org, copy: " + TEAM, t.mails[1]["Body"])
        self.assertEqual(sorted(t.stored), ["/Shared Documents/Desk/state/access-admins.json", "/Shared Documents/Desk/state/password-reminder-log-test.json"])

    def test_again_the_same_day_says_zero(self):
        t = run(Tenant(files()), live=False)
        t.mails.clear()
        run(t, live=False)
        self.assertEqual([m["Subject"] for m in t.mails], ["[TEST] Password reminders: 0 would go out now"])

    def test_a_test_does_not_count_for_real(self):
        t = run(Tenant(files()), live=False)
        t.mails.clear()
        run(t)
        self.assertEqual(len(t.mails), 4)

    def test_hold_goes_to_the_tester_too(self):
        t = run(Tenant({"v.xlsx": files()["v.xlsx"]}), live=False)
        self.assertEqual([m["To"] for m in t.mails], [TESTER])


class Gaps(unittest.TestCase):
    RIGHTS = RIGHTS + [["00007", "Hal", "", "A_B_PWADM", serial(inn(-99)), 2958465, "Active", serial(inn(-1))],
                       ["00008", "Ivy", "ivy@example.org", "WECHAT_PWADM", serial(inn(-99)), 2958465, "Active", serial(inn(-1))]]

    def gap_mails(self, t):
        return [m for m in t.mails if "in the data" in m["Subject"]]

    def test_one_mail_with_every_gap(self):
        t = run(Tenant(files(r=self.RIGHTS)), gaps=GAPS)
        [mail] = self.gap_mails(t)
        self.assertEqual((mail["To"], mail["Cc"], mail["Subject"]), (GAPS, None, "Social media passwords: 3 gaps in the data, 3 new"))
        for text in ("Accounts without an Access Admin (1)", "Orphan", "LOST_PWADM", "Entitlements without a safe in CyberArk (1)",
                     "WECHAT_PWADM", "Active Access Admins without an e-mail address (1)", "Hal"):
            self.assertIn(text, mail["Body"])
        self.assertEqual(len(t.mails), 5)  # the four reminders stay as they were

    def test_new_gaps_at_once_old_ones_weekly(self):
        t = run(Tenant(files(r=self.RIGHTS)), gaps=GAPS)
        t.mails.clear()
        run(t, now=NOW + timedelta(days=3), gaps=GAPS)
        self.assertEqual(self.gap_mails(t), [])
        more = vault([("SM-00345678-OZM", "Profile One", 20), ("SM-A_B-OZM", "Brand, <b>", -2), ("SM-LOST-OZM", "Orphan", 5), ("SM-GONE-OZM", "Ghost", 90)])
        t.files["v2.xlsx"] = (more, "2026-12-25T06:00:00Z")
        run(t, now=NOW + timedelta(days=4), gaps=GAPS)
        [mail] = self.gap_mails(t)
        self.assertTrue(mail["Subject"].endswith("4 gaps in the data, 1 new"))
        t.mails.clear()
        run(t, now=NOW + timedelta(days=11), gaps=GAPS)
        [mail] = self.gap_mails(t)
        self.assertTrue(mail["Subject"].endswith("4 gaps in the data"))

    def test_no_recipient_no_gap_mail(self):
        t = run(Tenant(files(r=self.RIGHTS)))
        self.assertEqual(self.gap_mails(t), [])

    def test_in_a_test_the_gap_mail_comes_second(self):
        t = run(Tenant(files(r=self.RIGHTS)), live=False, gaps=GAPS)
        self.assertEqual({m["To"] for m in t.mails}, {TESTER})
        self.assertIn("Gaps in the data: 3, mail now", t.mails[0]["Body"])
        self.assertIn("Would go to: " + GAPS, t.mails[1]["Body"])
        self.assertTrue(t.mails[1]["Subject"].startswith("[TEST] Social media passwords"))
        self.assertEqual(len(t.mails), 6)  # overview, gap mail, the four reminders


class Schedule(unittest.TestCase):
    def test_weekdays_at_8_with_the_stages_in_settings(self):
        d = definition()["definition"]
        [trigger] = d["triggers"].values()
        self.assertEqual(trigger["recurrence"]["schedule"], {"weekDays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], "hours": ["8"], "minutes": [0]})
        self.assertEqual(d["actions"]["Settings"]["inputs"]["stages"], [28, 14, 7])

    def test_other_stages_are_set_in_the_flow(self):
        d = definition(live=True)
        d["definition"]["actions"]["Settings"]["inputs"]["stages"] = [21]
        t = Tenant(files())
        Simulator(d, t, NOW, None).run()
        ann = [m for m in t.mails if m["To"] == "ann@example.org"][0]["Body"]
        self.assertIn("Profile One", ann)  # 3 weeks before Sun 10 Jan: Fri 18 Dec, passed
        self.assertIn("This reminder comes 3 weeks before the due date", ann.replace("<p>The reminder comes", "This reminder comes"))


class Prepare(unittest.TestCase):
    ANSWERS = {"flows": {"site": SITE, "folder": "/Shared Documents/Desk", "library": LIB}, "exports": {"site": SITE, "folder": "/Shared Documents/Exports", "library": LIB},
               "run_script": {"operation": "RunScriptProd", "parameters": {"source": "groups/1", "drive": "b!d", "scriptId": "s"}},
               "test_email": TESTER, "sensitivity_label": "0a1b2c3d-0000-4000-8000-00000000abcd", "mail_from": ""}

    def prepare(self, args, team=("nobody", TEAM.title())):
        clips, team = [], iter(team)
        pf.ask = lambda prompt: next(team) if "Team-Postfachs" in prompt else ""
        pf.clipboard_set = lambda value: clips.append(value) or True
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()) as out:
            Path(d, "_diagnostics").mkdir()
            Path(d, "_diagnostics", "automation.local.json").write_text(json.dumps(self.ANSWERS))
            code = pf.main(args, root=d)
        return code, clips, out.getvalue()

    def test_test_mode_is_the_default(self):
        code, clips, out = self.prepare(["rotation-exports"])
        self.assertEqual((code, len(clips)), (0, 1))
        for clip in clips:
            d = json.loads(clip)
            s = d["definition"]["actions"]["Settings"]["inputs"]
            self.assertEqual((s["mode"], s["leadDays"], s["team"], s["testTo"]), ("test", "@int('60')", TEAM, TESTER))
            self.assertTrue(d["displayName"].endswith(" (test)"))
            self.assertNotIn("__", clip)
        self.assertIn("Testmodus", out)

    def test_live_only_when_asked(self):
        _, clips, out = self.prepare(["rotation-exports", "--live"])
        s = json.loads(clips[0])["definition"]["actions"]["Settings"]["inputs"]
        self.assertEqual((s["mode"], s["leadDays"], s["testTo"]), ("live", "@int('28')", ""))
        self.assertEqual(s["gapsTo"], TESTER)  # the gap mail goes to the tester's address unless another is given
        self.assertNotIn(TESTER, json.dumps({k: v for k, v in s.items() if k != "gapsTo"}))
        self.assertIn("ECHTBETRIEB", out)
        for args in (["reminder", "--live"], ["--live"], ["rotation-exports", "--liv"]):
            self.assertEqual(self.prepare(args)[0], 2)


if __name__ == "__main__":
    unittest.main()

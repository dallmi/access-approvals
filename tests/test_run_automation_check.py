"""run_automation_check.py: a full guided run with scripted answers. Browser, clipboard and the
local tooling check are replaced; what is checked is the flow through the steps, that the
addresses stay out of the result, resuming, and that the package step refuses real flows.
Run with: python3 tests/test_run_automation_check.py"""
import io
import json
import sys
import tempfile
import zipfile
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "diagnostics" / "automation" / "scripts"))
import run_automation_check as rac  # noqa: E402

SITE = "https://contoso.sharepoint.com/sites/team-x"
INSTANCE = "https://org0.crm4.dynamics.com"
SP_REPORT = ("## SharePoint probe - 2026-12-09\n\n| Check | Result | Detail |\n|---|---|---|\n"
             "| Create a list via REST | PASS |  |\n| Apply a site script to this site (ExecuteTemplateScript) | FAIL | HTTP 403 |")
DV_REPORT = ("## Dataverse probe - 2026-12-09\n\n| Check | Result | Detail |\n|---|---|---|\n"
             "| Create a cloud flow by script (POST workflows, category 5) | PASS | created as draft (off) |")


class Fake:
    def __init__(self, answers):
        self.answers = list(answers)
        self.clip = None
        self.opened = []
        self.asked = []

    def ask(self, prompt, choices=None, default=None):
        self.asked.append(prompt)
        if not self.answers:
            raise AssertionError("no scripted answer left for: " + prompt)
        a = self.answers.pop(0)
        if choices:
            a = a or default or ""
            if a[:1].lower() not in choices:
                raise AssertionError(f"answer {a!r} not allowed for: {prompt}")
        return a

    def clipboard_set(self, text):
        self.clip = text
        return True

    def clipboard_get(self):
        if self.clip and "sharepoint-probe" in self.clip[:200].lower() or (self.clip and "AAProbe.ready" in self.clip):
            return SP_REPORT
        if self.clip and "AAFlowProbe.ready" in self.clip:
            return DV_REPORT
        return self.clip


def install(fake):
    rac.ask, rac.clipboard_set, rac.clipboard_get = fake.ask, fake.clipboard_set, fake.clipboard_get
    rac.open_browser = fake.opened.append
    rac.local_tooling_check.run_checks = lambda root: ({
        "verdict": {"signin_endpoint_reachable": True, "unsigned_ps_scripts_allowed": True, "pnp_installed": False,
                    "package_install_possible": True, "dataverse_reachable": True},
        "powershell": {"version": "5.1", "language_mode": "FullLanguage", "effective_policy": "AllSigned", "modules": {}},
        "clis": {"pac": None}, "network": [{"endpoint": "Entra ID sign-in", "python": "200", "powershell": "200"}]}, None)


def export_zip(path):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("manifest.json", json.dumps({"resources": {"r": {"type": "Microsoft.Flow/flows", "suggestedCreationType": "Update", "details": {}}}}))
        z.writestr("Microsoft.Flow/flows/abc/definition.json", json.dumps({"properties": {"definition": {}}}))


def main():
    checks = []
    with tempfile.TemporaryDirectory() as d:
        exp = Path(d, "export.zip")
        export_zip(exp)
        answers = [
            SITE + "/SitePages/Home.aspx", "y", "",     # step 2: address, console opened, Enter after DONE
            "",                                           # step 3: scratch flow saved
            "y", "y", "n", "", "y", "y", "y", "y", "y",   # M5 M5d M2(n + empty note) M3 M4 M4d M6 M1
            INSTANCE + "/main.aspx", "y", "",            # step 4: instance url, console opened, Enter
            "y", f'"{exp}"', "y",                         # step 5: it is the scratch flow, zip path, result
            "y", "y",                                     # step 6: build factory, result
        ]
        fake = Fake(answers)
        install(fake)
        out = io.StringIO()
        with redirect_stdout(out):
            rac.main(d)
        res = next(Path(d, "_diagnostics").glob("automation-results-*.md")).read_text()
        local = json.loads(Path(d, "_diagnostics", "automation.local.json").read_text())
        checks += [
            (not fake.answers, "every scripted answer used"),
            (local["site_url"] == SITE and local["instance_url"] == INSTANCE, "addresses kept on the machine, page part cut off"),
            ("contoso" not in res and "org0" not in res, "no address in the result"),
            ("**Lists:** highest proven rung L1" in res, "lists rung L1 (site script refused)"),
            ("**Flows:** highest proven rung F3" in res, "flows rung F3"),
            ("| F2 | flow factory | yes |" in res and "| F1b | import package with own definition | yes |" in res, "package and factory recorded"),
            ("| F1c | solutions | no |" in res, "solutions answer recorded"),
            ("| L3 | headless (PnP/Graph) | open - needs an app registration (IT) |" in res, "headless shown as open, not as proven"),
            (Path(d, "_diagnostics", "probe-package.zip").is_file(), "package built"),
            ('"suggestedCreationType": "New"' in zipfile.ZipFile(Path(d, "_diagnostics", "probe-package.zip")).read("manifest.json").decode(), "package suggests Create as new"),
            ("Compose_probe" in (fake.clip or ""), "factory definition on the clipboard"),
            (any("viewlsts.aspx" in u for u in fake.opened) and any(u.endswith("/api/data/v9.2/") for u in fake.opened), "browser opened on site and Dataverse"),
            ("!! Use only the throwaway flow" in out.getvalue(), "throwaway-flow rule shown"),
        ]

        # resume: a second run skips every finished step and asks only 'continue?'
        fake2 = Fake(["y"])
        install(fake2)
        with redirect_stdout(io.StringIO()):
            rac.main(d)
        checks.append((not fake2.answers and len(fake2.asked) == 1, "second run resumes without asking again"))
        diag = Path(d, "_diagnostics")
        checks.append((not list(diag.glob("automation-results-*-before-*.md")), "unchanged result is not duplicated"))

        # --redo dataverse: only that probe runs again; the earlier result is kept, not overwritten
        global DV_REPORT
        DV_REPORT = DV_REPORT.replace("| PASS | created", "| FAIL | HTTP 403")
        fake3 = Fake(["y", "y", "y", ""])   # continue, saved address still right, console opened, Enter after DONE
        install(fake3)
        with redirect_stdout(io.StringIO()):
            rac.main(d, redo=["dataverse"])
        before = list(diag.glob("automation-results-*-before-*.md"))
        new = next(diag.glob("automation-results-????-??-??.md")).read_text()
        checks += [
            (not fake3.answers, "redo asks only for the Dataverse step"),
            (len(before) == 1 and "highest proven rung F3" in before[0].read_text(), "earlier result kept as -before- copy"),
            ("highest proven rung F2" in new, "new result reflects the redone step"),
        ]

        # starting over needs a typed 'yes' and keeps a copy of the answers
        fake4 = Fake(["n", "no"])
        install(fake4)
        names = ("step_local", "step_sharepoint", "step_manual", "step_dataverse", "step_package", "step_factory")
        saved = {n: getattr(rac, n) for n in names}
        for n in names:
            setattr(rac, n, lambda run: None)
        try:
            with redirect_stdout(io.StringIO()):
                rac.main(d)
        finally:
            for n, f in saved.items():
                setattr(rac, n, f)
        state = json.loads(Path(diag, "automation-progress.json").read_text())
        checks.append(("factory" in state and not list(diag.glob("automation-progress-before-*.json")), "start over without 'yes' keeps everything"))

    # package step refuses anything but the throwaway flow
    with tempfile.TemporaryDirectory() as d:
        run = rac.Run(d)
        run.state["M1"] = "y"
        fake3 = Fake(["n"])
        install(fake3)
        with redirect_stdout(io.StringIO()):
            rac.step_package(run)
        checks.append((run.state["package"].startswith("skipped") and not Path(d, "_diagnostics", "probe-package.zip").exists(),
                       "package step skipped when the export is not the throwaway flow"))

    # addresses as they come from the browser
    host = "https://contoso.sharepoint.com"
    cases = [
        (host + "/:f:/r/teams/Comms-POC/Shared%20Documents/AI%20Factory/Desk?d=w123&csf=1&web=1&e=abc", host + "/teams/Comms-POC"),
        (host + "/:f:/s/TeamX/EaBcD123?e=x", host + "/sites/TeamX"),
        (host + "/:x:/t/TeamY/EaBcD123", host + "/teams/TeamY"),
        (host + "/sites/TeamZ/Lists/Tasks/AllItems.aspx", host + "/sites/TeamZ"),
        ('"' + host + '/sites/TeamZ"', host + "/sites/TeamZ"),
        ("https://contoso-my.sharepoint.com/personal/someone/Documents", None),
        ("https://example.org/sites/x", None),
    ]
    for raw, want in cases:
        checks.append((rac.site_address(raw) == want, "site address from " + raw.split(".com", 1)[-1][:40]))

    for raw, want in [("https://org0.api.crm4.dynamics.com/api/data/v9.2", "https://org0.crm4.dynamics.com"),
                      ("https://org0.crm4.dynamics.com/main.aspx?appid=1", "https://org0.crm4.dynamics.com"),
                      ("https://org0.crm.dynamics.com/", "https://org0.crm.dynamics.com"),
                      ("https://example.org/api", None)]:
        checks.append((rac.dataverse_address(raw) == want, "dataverse address from " + raw[8:40]))

    fails = 0
    for good, msg in checks:
        print(("ok   " if good else "FAIL ") + msg)
        fails += not good
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())

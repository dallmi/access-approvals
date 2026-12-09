"""Automation check - guided run (Python standard library only, 3.8+).

Walks through the whole check in one go and writes one result file:

  1. local tooling (PowerShell, modules, CLIs, network)
  2. SharePoint probe in the browser console, including the write tests
  3. short questions about the Power Automate portal
  4. Dataverse probe (only if the environment has Dataverse)
  5. package import test (only if Import Package is available)
  6. flow factory test (only if the Power Automate Management connector is allowed)

Run in the Anaconda Prompt, from anywhere:
  python <install folder>\\diagnostics\\automation\\scripts\\run_automation_check.py

The site address (and the Dataverse address, if any) is asked once and kept only on
this machine, in _diagnostics\\automation.local.json. It never goes into a report.
Progress is saved after every step: stop at any time and run again to continue.
Result: _diagnostics\\automation-results-<date>.md
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
AUTOMATION = HERE.parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import local_tooling_check  # noqa: E402
import patch_flow_package  # noqa: E402

SP_URL = re.compile(r"^https://[A-Za-z0-9-]+\.sharepoint\.com/(sites|teams)/[^/?#\s]+", re.I)
# Links that SharePoint puts into the address bar or "Copy link": /:f:/r/<real path>, /:f:/s/<site>/..., /:f:/t/<site>/...
SP_LINK = re.compile(r"^(https://[A-Za-z0-9-]+\.sharepoint\.com)/:[a-z]:/([rst])/(.*)$", re.I)


def site_address(raw):
    """Team-site address from any address of the site (folder, list, page, sharing link), or None."""
    url = raw.strip().strip('"').strip()
    m = SP_LINK.match(url)
    if m:
        host, kind, rest = m.groups()
        prefix = {"r": "", "s": "sites/", "t": "teams/"}[kind.lower()]
        url = host + "/" + prefix + rest
    m = SP_URL.match(url)
    return m.group(0) if m else None


def dataverse_address(raw):
    """Instance address from the instance url or the Web API endpoint (https://<org>.api.crm<N>.dynamics.com/api/data/v9.2).
    The probe must run on the app address without '.api', where the browser holds the sign-in."""
    url = re.sub(r"^(https://[A-Za-z0-9-]+)\.api\.(crm\d*\.dynamics\.com)", r"\1.\2", raw.strip().strip('"').strip(), flags=re.I)
    m = DV_URL.match(url)
    return m.group(0) if m else None


DV_URL = re.compile(r"^https://[A-Za-z0-9-]+\.crm\d*\.dynamics\.com", re.I)

# Appended to a probe when it goes to the clipboard: run the write tests at once and copy the report.
SP_SUFFIX = """
;(async function () {
  await AAProbe.ready;
  if (%(write)s) { await AAProbe.writeTest(); await AAProbe.siteScriptTest(); }
  var r = AAProbe.report();
  try { copy(r); console.log('%%cDONE - report copied. Back to the Anaconda Prompt and press Enter.', 'font-weight:bold;font-size:14px'); }
  catch (e) { console.log('DONE - now type:  copy(AAProbe.report())  and press Enter, then go back to the Anaconda Prompt.'); }
})();
"""
DV_SUFFIX = """
;(async function () {
  await AAFlowProbe.ready;
  if (%(write)s) { await AAFlowProbe.writeTest(); }
  var r = AAFlowProbe.report();
  try { copy(r); console.log('%%cDONE - report copied. Back to the Anaconda Prompt and press Enter.', 'font-weight:bold;font-size:14px'); }
  catch (e) { console.log('DONE - now type:  copy(AAFlowProbe.report())  and press Enter, then go back to the Anaconda Prompt.'); }
})();
"""

MANUAL = [
    ("M5", "make.powerautomate.com -> gear icon (top right) -> Session details.\n"
           "   Is there a line 'Instance url'?", "yn"),
    ("M5d", "In the same window: is the selected environment the default one\n"
            "   (environment name often ends in '(default)')?", "yn?"),
    ("M2", "Left menu: is there 'Solutions'? Open it: is there '+ New solution' and 'Import solution'?\n"
           "   y = all there, p = Solutions visible but greyed out / partly, n = no Solutions", "ypn"),
    ("M3", "Open 'ZZ Automation scratch' in the designer. Right-click 'Compose' -> 'Copy action'.\n"
           "   Paste into Notepad. Is it readable text starting with { (JSON)?", "yn?"),
    ("M4", "Still in 'ZZ Automation scratch': + Add an action, search 'Power Automate Management'.\n"
           "   y = offered, b = shown but blocked by a policy (DLP) message, n = not found", "ybn"),
    ("M4d", "If offered: add its action 'Create Flow'. Is there a field 'Flow Definition'\n"
            "   (maybe under 'Show all' / advanced parameters)? Then leave WITHOUT saving.", "yn?"),
    ("M6", "Open a SharePoint list of the team site -> 'Integrate' -> 'Power Automate' -> 'Create a flow'.\n"
           "   Does it offer to create a flow? (Only look - cancel, do not create one.)", "yn?"),
    ("M1", "make.powerautomate.com -> My flows -> 'Import'. Is 'Import Package (Legacy)' there?", "yn"),
]


SCRATCH_RULE = ("   !! Use only the throwaway flow 'ZZ Automation scratch' for this check. Do not open,\n"
                "   !! export or import any real or production flow.")


# ------------------------------------------------------------------ small helpers (replaced in tests)
def ask(prompt, choices=None, default=None):
    """choices: string of single letters, e.g. 'yn'. Returns the letter, or the free text."""
    hint = ""
    if choices:
        hint = " [" + "/".join(c.upper() if c == default else c for c in choices) + "]"
    drain_input()
    while True:
        ans = input(prompt + hint + " ").strip()
        if not choices:
            return ans
        if not ans and default:
            return default
        if ans[:1].lower() in choices:
            return ans[:1].lower()
        print("   Please answer with one of: " + ", ".join(choices))


def drain_input():
    """Drop anything typed or pasted into the console before the question was shown, so that
    pasted text cannot answer later questions by accident."""
    if os.name != "nt":
        return
    try:
        import msvcrt
        dropped = 0
        while msvcrt.kbhit():
            msvcrt.getwch()
            dropped += 1
        if dropped:
            print(f"   (ignored {dropped} characters typed or pasted before this question - nothing needs pasting here)")
    except (ImportError, OSError):
        pass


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


def clipboard_get():
    try:
        if os.name == "nt":
            out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"],
                                 capture_output=True, check=True)
            return out.stdout.decode("utf-8", errors="replace")
        if sys.platform == "darwin":
            return subprocess.run(["pbpaste"], capture_output=True, check=True).stdout.decode("utf-8", errors="replace")
    except (OSError, subprocess.CalledProcessError):
        pass
    return None


def open_browser(url):
    if os.name == "nt":
        try:
            subprocess.Popen(["cmd", "/c", "start", "", "msedge", url])
            return
        except OSError:
            pass
    webbrowser.open(url)


def paste_block(prompt):
    print(prompt + "  (paste it, then a line with only END)")
    lines = []
    while True:
        line = input()
        if line.strip() == "END":
            return "\n".join(lines)
        lines.append(line)


# ------------------------------------------------------------------ state
class Run:
    def __init__(self, root):
        self.dir = Path(root) / "_diagnostics"
        self.dir.mkdir(exist_ok=True)
        self.local_file = self.dir / "automation.local.json"
        self.progress_file = self.dir / "automation-progress.json"
        self.local = self._load(self.local_file)
        self.state = self._load(self.progress_file)

    @staticmethod
    def _load(p):
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save(self):
        self.progress_file.write_text(json.dumps(self.state, indent=2), encoding="utf-8")
        self.local_file.write_text(json.dumps(self.local, indent=2), encoding="utf-8")

    def done(self, key):
        return key in self.state

    def put(self, key, value):
        self.state[key] = value
        self.save()


def heading(n, text):
    print("\n" + "=" * 78 + f"\n Step {n} - {text}\n" + "=" * 78)


def address(run, key, parse, prompt):
    """Ask for an address once, keep it only in automation.local.json."""
    if run.local.get(key):
        print(f"   Using the address saved on this machine ({key}).")
        if ask("   Still the right one?", "yn", "y") == "y":
            return run.local[key]
    while True:
        raw = ask(prompt)
        found = parse(raw)
        if found:
            run.local[key] = found
            run.save()
            path = "/" + found.split("://", 1)[-1].partition("/")[2]
            print("   Using " + (path if path != "/" else "the environment") + " (saved on this machine only).")
            return found
        if "-my.sharepoint.com" in raw.lower():
            print("   That is your personal OneDrive, not a team site. Open the team site's folder instead.")
        else:
            print("   That does not look right. Copy it from the browser's address bar.")


def probe_report(run, marker, console_hint):
    """Wait for the probe's report on the clipboard, fall back to pasting."""
    while True:
        ask("   When the console says DONE, press Enter here.")
        text = clipboard_get()
        if text and text.lstrip().startswith(marker):
            return text.strip()
        print("   The clipboard does not hold the report (yet).")
        print("   In the console type:  " + console_hint + "  and press Enter.")
        c = ask("   Then: Enter = read the clipboard again, p = paste it here by hand, s = skip", "eps", "e")
        if c == "p":
            text = paste_block("   Paste the report")
            if text.strip():
                return text.strip()
        if c == "s":
            return None


def browser_step(run, url, probe_file, suffix, marker, console_hint):
    script = (AUTOMATION / probe_file).read_text(encoding="utf-8") + suffix
    open_browser(url)
    copied = clipboard_set(script)
    print("   Edge opens the page. Sign in if asked, wait until the page has loaded.")
    print("   Then: F12 -> tab 'Console' -> click into it -> Ctrl+V -> Enter.")
    print("   (If Edge says 'allow pasting', type  allow pasting  and press Enter, then Ctrl+V again.)")
    if not copied:
        print("   Could not use the clipboard. Open this file, copy all of it and paste it instead:")
        print("   " + str(AUTOMATION / probe_file))
    if ask("   Did the console open and accept the paste?", "yn", "y") == "n":
        return "console blocked", None
    return "ok", probe_report(run, marker, console_hint)


# ------------------------------------------------------------------ steps
def step_local(run):
    heading(1, "local tooling (about 1 minute)")
    if run.done("local"):
        print("   Done before - skipped.")
        return
    report, _ = local_tooling_check.run_checks(run.dir.parent)
    run.put("local", {"verdict": report["verdict"],
                      "powershell": {k: report["powershell"].get(k) for k in ("version", "language_mode", "effective_policy")},
                      "modules": {k: v for k, v in (report["powershell"].get("modules") or {}).items() if v},
                      "clis": {k: v for k, v in report["clis"].items() if v and k in ("pac", "az", "m365", "node", "dotnet", "pwsh")},
                      "network": report["network"]})


def step_sharepoint(run):
    heading(2, "SharePoint probe on the team site (about 3 minutes)")
    if run.done("sharepoint"):
        print("   Done before - skipped.")
        return
    url = address(run, "site_url", site_address,
                  "   Paste the team site's address (e.g. https://<name>.sharepoint.com/sites/<site>):")
    write = run.local.get("write_tests", True)
    print("   The write tests create a list 'ZZ_AutomationProbe_<time>' (and one via site script),")
    print("   add columns and an item, and move the lists to the site's recycle bin.")
    status, rep = browser_step(run, url + "/_layouts/15/viewlsts.aspx", "sharepoint-probe.js",
                               SP_SUFFIX % {"write": "true" if write else "false"},
                               "## SharePoint probe", "copy(AAProbe.report())")
    run.put("M7", "no" if status == "console blocked" else "yes")
    run.put("sharepoint", rep or status)


def step_manual(run):
    heading(3, "a few questions about the Power Automate portal (about 5 minutes)")
    print("   Open https://make.powerautomate.com in Edge. Answer y = yes, n = no, ? = could not tell.")
    open_browser("https://make.powerautomate.com")
    print(SCRATCH_RULE)
    if not run.done("scratch"):
        print("   First create a throwaway flow for this check (1 minute):")
        print("     Create -> Instant cloud flow -> name  ZZ Automation scratch  -> 'Manually trigger a flow'")
        print("     -> Create -> + New step -> 'Compose' -> type  probe  into Inputs -> Save.")
        ask("   Press Enter when 'ZZ Automation scratch' is saved.")
        run.put("scratch", "created")
    for key, question, choices in MANUAL:
        if run.done(key):
            continue
        if key == "M4d" and run.state.get("M4") != "y":
            run.put(key, "-")
            continue
        print()
        ans = ask(f" {key}: {question}", choices)
        note = ""
        if ans in ("n", "b", "p"):
            note = ask("   Error text or remark, if any (Enter = none; no names or addresses please):")
        run.put(key, ans + (" - " + note if note else ""))


def step_dataverse(run):
    heading(4, "Dataverse probe (about 3 minutes)")
    if run.done("dataverse"):
        print("   Done before - skipped.")
        return
    if not str(run.state.get("M5", "")).startswith("y"):
        print("   No instance url (M5) - the environment has no Dataverse. Skipped.")
        run.put("dataverse", "no Dataverse")
        return
    url = address(run, "instance_url", dataverse_address,
                  "   Paste the 'Instance url' (Session details) or the 'Web API endpoint'\n"
                  "   (make.powerapps.com -> gear -> Developer resources):")
    status, rep = browser_step(run, url + "/api/data/v9.2/", "dataverse-probe.js",
                               DV_SUFFIX % {"write": "true" if run.local.get("write_tests", True) else "false"},
                               "## Dataverse probe", "copy(AAFlowProbe.report())")
    run.put("dataverse", rep or status)


def step_package(run):
    heading(5, "import a flow package with our own definition (about 5 minutes)")
    if run.done("package"):
        print("   Done before - skipped.")
        return
    if not str(run.state.get("M1", "")).startswith("y"):
        print("   'Import Package (Legacy)' is not available (M1). Skipped.")
        run.put("package", "not available")
        return
    print(SCRATCH_RULE)
    print("   Export the throwaway flow: My flows -> ... next to 'ZZ Automation scratch' -> Export")
    print("   -> Package (.zip) -> name it -> Export.")
    if ask("   Is the exported flow 'ZZ Automation scratch' (and not a real flow)?", "yn") != "y":
        print("   Then this step is skipped. Only ever export the throwaway flow for this test.")
        run.put("package", "skipped - no throwaway flow exported")
        return
    while True:
        raw = ask("   Drag the downloaded .zip into this window and press Enter (s = skip):")
        if raw.lower() == "s":
            run.put("package", "skipped")
            return
        src = Path(raw.strip().strip('"'))
        if src.is_file() and src.suffix.lower() == ".zip":
            break
        print("   No .zip file found at that path.")
    out = run.dir / "probe-package.zip"
    try:
        patch_flow_package.patch(str(src), str(AUTOMATION / "flows" / "probe-minimal.json"), str(out))
    except (SystemExit, ValueError, OSError) as e:  # SystemExit: the package has not exactly one flow
        print(f"   Could not build the package: {e}")
        run.put("package", f"build failed: {e}")
        return
    print(f"   Built: {out}")
    print("   Import it: My flows -> Import -> Import Package (Legacy) -> Upload -> that file.")
    print("   IMPORTANT: under IMPORT SETUP set the flow to 'Create as new' - never 'Update'.")
    print("   Pick your connections if asked, then Import.")
    ans = ask("   Did 'ZZ Automation probe - minimal' appear, and can it be turned on and run (Test -> Manually)?\n"
              "   y = runs, i = imported but does not run, n = import failed", "yin")
    note = ask("   Error text, if any (Enter = none):") if ans != "y" else ""
    print("   Afterwards delete 'ZZ Automation probe - minimal' and 'ZZ Automation scratch' (My flows -> ... -> Delete).")
    run.put("package", ans + (" - " + note if note else ""))


def step_factory(run):
    heading(6, "flow factory: a flow that creates flows (about 10 minutes)")
    if run.done("factory"):
        print("   Done before - skipped.")
        return
    if not (str(run.state.get("M4", "")).startswith("y") and str(run.state.get("M4d", "")).startswith("y")):
        print("   The Power Automate Management connector or its definition field is not available (M4). Skipped.")
        run.put("factory", "not available")
        return
    if ask("   Build the factory now? (about 10 minutes, steps follow)", "yn", "y") == "n":
        run.put("factory", "skipped")
        return
    print("""
   1. Create -> Instant cloud flow -> name 'ZZ Flow factory' -> 'Manually trigger a flow' -> Create.
   2. Click the trigger -> + Add an input -> Text -> name it  definitionJson
   3. + New step -> Power Automate Management -> 'Create Flow'
        Environment:        the current one from the list
        Flow Display Name:  ZZ Automation probe - factory
        Flow State:         Stopped
        Flow Definition:    expression  json(triggerBody()['text'])?['definition']
   4. Save. Then Test -> Manually -> Run flow.""")
    text = (AUTOMATION / "flows" / "probe-minimal.json").read_text(encoding="utf-8")
    compact = json.dumps(json.loads(text), separators=(",", ":"))
    if clipboard_set(compact):
        print("   5. The definition is on the clipboard: paste it (Ctrl+V) into 'definitionJson', then Run.")
    else:
        print("   5. Paste the content of this file into 'definitionJson', then Run:\n      " + str(AUTOMATION / "flows" / "probe-minimal.json"))
    ans = ask("   Did a flow 'ZZ Automation probe - factory' appear in My flows, and can it be turned on?\n"
              "   y = yes, c = created but cannot be turned on, n = the factory run failed", "ycn")
    note = ask("   Error text, if any (Enter = none):") if ans != "y" else ""
    print("   Delete the created probe flow. Keep 'ZZ Flow factory' if it worked - it is the basis of rung F2.")
    run.put("factory", ans + (" - " + note if note else ""))


# ------------------------------------------------------------------ result
def passed(report, label):
    return bool(report) and bool(re.search(r"\|\s*" + re.escape(label) + r"[^|]*\|\s*PASS\s*\|", report))


def rungs(s):
    sp, dv = s.get("sharepoint") or "", s.get("dataverse") or ""
    v = (s.get("local") or {}).get("verdict", {})
    local_ok = v.get("signin_endpoint_reachable") and v.get("unsigned_ps_scripts_allowed") and \
        (v.get("pnp_installed") or v.get("package_install_possible"))
    lists = [("L0", "by hand", True),
             ("L1", "console script (REST)", passed(sp, "Create a list via REST")),
             ("L2", "site script", passed(sp, "Apply a site script")),
             ("L3", "headless (PnP/Graph)", "open - needs an app registration (IT)" if local_ok else False)]
    flows = [("F0", "by hand from a guide", True),
             ("F1a", "paste actions as JSON", str(s.get("M3", "")).startswith("y")),
             ("F1b", "import package with own definition", str(s.get("package", "")).startswith("y")),
             ("F1c", "solutions", str(s.get("M2", "")).startswith("y")),
             ("F2", "flow factory", str(s.get("factory", "")).startswith("y")),
             ("F3", "Dataverse Web API", passed(dv, "Create a cloud flow by script")),
             ("F4", "headless (pac/Dataverse SDK)", "open - needs an app registration (IT)" if local_ok and v.get("dataverse_reachable") else False)]
    return lists, flows


def write_result(run):
    s = run.state
    lists, flows = rungs(s)
    best = lambda rows: [r for r in rows if r[2] is True][-1]  # noqa: E731 - proven routes only
    lines = [f"# Automation check - results {dt.date.today().isoformat()}", "",
             "No addresses, names or ids in this file: only yes/no, counts and status codes.", "",
             f"**Lists:** highest proven rung {best(lists)[0]} ({best(lists)[1]})  ",
             f"**Flows:** highest proven rung {best(flows)[0]} ({best(flows)[1]})", "",
             "'open' = the network and machine allow it, but it was not tried: it needs an app registration.", "",
             "| Rung | Route | Works |", "|---|---|---|"]
    lines += [f"| {k} | {t} | {ok if isinstance(ok, str) else ('yes' if ok else 'no')} |" for k, t, ok in lists + flows]
    lines += ["", "## Portal answers", "", "| Check | Answer |", "|---|---|"]
    lines += [f"| {k} | {s.get(k, '-')} |" for k in ("M1", "M2", "M3", "M4", "M4d", "M5", "M5d", "M6", "M7")]
    lines += ["", "## Package import (F1b)", "", str(s.get("package", "-")),
              "", "## Flow factory (F2)", "", str(s.get("factory", "-")), ""]
    for key in ("sharepoint", "dataverse"):
        val = s.get(key, "-")
        lines += [val if str(val).startswith("##") else f"## {key}\n\n{val}", ""]
    loc = s.get("local") or {}
    lines += ["## Local tooling", "", "```", json.dumps({k: loc.get(k) for k in ("verdict", "powershell", "modules", "clis")}, indent=2),
              "```", "", "| Endpoint | Python | PowerShell |", "|---|---|---|"]
    lines += [f"| {r['endpoint']} | {r['python']} | {r.get('powershell', '-')} |" for r in loc.get("network", [])]
    text = "\n".join(lines) + "\n"
    # Last guard: nothing that looks like an address of the tenant goes into the result.
    text = re.sub(r"https://[A-Za-z0-9.-]+\.(sharepoint\.com|dynamics\.com)\S*", "<address removed>", text)
    out = run.dir / f"automation-results-{dt.date.today().isoformat()}.md"
    if out.exists() and out.read_text(encoding="utf-8") != text:
        keep = out.with_name(out.stem + "-before-" + dt.datetime.now().strftime("%H%M%S") + ".md")
        out.replace(keep)
        print(f"   Earlier result kept as {keep.name}")
    out.write_text(text, encoding="utf-8")
    return out, best(lists), best(flows)


def main(root=None, redo=None):
    run = Run(root or ROOT)
    print("Automation check - guided run. About 30 minutes; you can stop at any time and continue later.")
    for key in redo or ():
        if run.state.pop(key, None) is not None:
            print(f"   Step '{key}' will run again.")
        if key == "dataverse" and not str(run.state.get("M5", "")).startswith("y"):
            run.state["M5"] = "y"  # redoing the Dataverse probe implies there is an instance url
        run.save()
    if run.state:
        if ask("A run from before was found. Continue where you left off? (n = start over)", "yn", "y") == "n":
            if ask("   Starting over clears today's answers (a copy is kept). Type  yes  to confirm:").lower() == "yes":
                keep = run.progress_file.with_name("automation-progress-before-" + dt.datetime.now().strftime("%H%M%S") + ".json")
                keep.write_text(json.dumps(run.state, indent=2), encoding="utf-8")
                print(f"   Earlier answers kept in {keep.name}")
                run.state = {}
                run.save()
    if "write_tests" not in run.local:
        run.local["write_tests"] = True
        run.save()
    for step in (step_local, step_sharepoint, step_manual, step_dataverse, step_package, step_factory):
        step(run)
    out, bl, bf = write_result(run)
    print("\n" + "=" * 78)
    print(f" Lists: highest rung {bl[0]} ({bl[1]})")
    print(f" Flows: highest rung {bf[0]} ({bf[1]})")
    print(f" Result: {out}")
    print(" Send this file (or paste its content into the chat). It holds no addresses or names.")
    print("=" * 78)
    return 0


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Automation check - guided run")
    ap.add_argument("--redo", nargs="+", metavar="STEP", default=[],
                    help="run these steps again: local sharepoint dataverse package factory, or a question id like M5")
    args = ap.parse_args()
    try:
        code = main(redo=args.redo)
    except KeyboardInterrupt:
        print("\nStopped. Progress is saved - run again to continue.")
        code = 1
    if os.name == "nt" and sys.stdin and sys.stdin.isatty():
        input("\nPress Enter to close.")
    sys.exit(code)

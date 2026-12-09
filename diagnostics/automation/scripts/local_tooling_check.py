"""Automation check - local tooling (Python standard library only, 3.8+).

Answers: could SharePoint lists and Power Automate flows be scripted from
this machine *outside* the browser (PowerShell modules, CLIs, Python SDKs),
and does the network let those tools reach Microsoft's endpoints?

It only looks. It installs nothing, signs in nowhere and changes no settings.
The report holds no user name, machine name, paths or internal host names:
only versions, yes/no and HTTP status codes.

Run:   python diagnostics/automation/scripts/local_tooling_check.py
Output: a table on screen and _diagnostics/automation-local-<date>.json
"""
import datetime as dt
import importlib.util
import json
import os
import platform
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
TIMEOUT = 12

# Public Microsoft and package endpoints. Any HTTP answer (also 401/403/404)
# means the network lets the request through; only no answer means blocked.
ENDPOINTS = [
    ("Entra ID sign-in", "https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration"),
    ("Microsoft Graph", "https://graph.microsoft.com/v1.0/"),
    ("Dataverse discovery", "https://globaldisco.crm.dynamics.com/api/discovery/v2.0/Instances"),
    ("Power Platform API", "https://api.powerplatform.com/"),
    ("Power Automate legacy API (unsupported)", "https://api.flow.microsoft.com/"),
    ("PowerShell Gallery", "https://www.powershellgallery.com/api/v2/"),
    ("NuGet (pac CLI as dotnet tool)", "https://api.nuget.org/v3/index.json"),
    ("PyPI (msal)", "https://pypi.org/simple/msal/"),
    ("npm registry (CLI for Microsoft 365)", "https://registry.npmjs.org/@pnp%2fcli-microsoft365"),
]

PS_MODULES = [
    "PnP.PowerShell",
    "Microsoft.Online.SharePoint.PowerShell",
    "Microsoft.Graph.Authentication",
    "Microsoft.PowerApps.PowerShell",
    "Microsoft.PowerApps.Administration.PowerShell",
    "Microsoft.Xrm.Data.PowerShell",
]

CLIS = ["pac", "az", "m365", "node", "npm", "dotnet", "git", "pwsh", "powershell", "winget", "code"]

PY_PACKAGES = ["msal", "azure.identity", "office365", "requests"]


def run(cmd, timeout=TIMEOUT * 3):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return p.returncode, (p.stdout or "").strip(), (p.stderr or "").strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, "", type(e).__name__


def powershell_exe():
    for name in ("powershell", "pwsh"):
        if shutil.which(name):
            return name
    return None


def ps(exe, script):
    return run([exe, "-NoProfile", "-NonInteractive", "-Command", script])


def check_powershell():
    exe = powershell_exe()
    if not exe:
        return {"available": False}
    out = {"available": True, "exe": exe}
    _, v, _ = ps(exe, "$PSVersionTable.PSVersion.ToString()")
    out["version"] = v or "?"
    _, lm, _ = ps(exe, "$ExecutionContext.SessionState.LanguageMode")
    out["language_mode"] = lm or "?"  # ConstrainedLanguage = AppLocker/WDAC restricts scripts
    _, pol, _ = ps(exe, "Get-ExecutionPolicy -List | ForEach-Object { \"$($_.Scope)=$($_.ExecutionPolicy)\" }")
    out["execution_policy"] = [x for x in pol.splitlines() if x.strip()]
    _, eff, _ = ps(exe, "Get-ExecutionPolicy")
    out["effective_policy"] = eff or "?"
    mods = {}
    for m in PS_MODULES:
        _, v, _ = ps(exe, f"(Get-Module -ListAvailable -Name '{m}' | Sort-Object Version -Descending | Select-Object -First 1).Version.ToString()")
        mods[m] = v or None
    out["modules"] = mods
    return out


def check_clis():
    found = {}
    for c in CLIS:
        p = shutil.which(c)
        if not p:
            found[c] = None
            continue
        code, v, err = run([p, "--version"], timeout=20)
        first = (v or err).splitlines()[0][:60] if (v or err) else ""
        found[c] = first or "found"
    return found


def check_python():
    pkgs = {}
    for name in PY_PACKAGES:
        try:
            pkgs[name] = importlib.util.find_spec(name) is not None
        except (ImportError, ValueError):
            pkgs[name] = False
    mirror = bool(os.environ.get("PIP_INDEX_URL")) or bool(run([sys.executable, "-m", "pip", "config", "list"])[1])
    return {"version": platform.python_version(), "packages": pkgs, "pip_mirror_configured": mirror}


def probe_python(url):
    """Python's own HTTP stack with the system proxy settings (no proxy auth)."""
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": "automation-check/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=ssl.create_default_context()) as r:
            return str(r.status)
    except urllib.error.HTTPError as e:
        return str(e.code)
    except urllib.error.URLError as e:
        reason = e.reason
        if isinstance(reason, ssl.SSLError):
            return "TLS: certificate not trusted"
        return "no answer (" + type(reason).__name__ + ")"
    except Exception as e:  # noqa: BLE001 - report anything as blocked
        return "no answer (" + type(e).__name__ + ")"


def probe_powershell(exe, url):
    """Windows HTTP stack with the signed-in user's proxy credentials."""
    script = (
        "try { (Invoke-WebRequest -Uri '" + url + "' -UseBasicParsing -UseDefaultCredentials "
        "-TimeoutSec " + str(TIMEOUT) + ").StatusCode } catch { "
        "if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } "
        "else { 'no answer (' + $_.Exception.GetType().Name + ')' } }"
    )
    script = "[Net.WebRequest]::DefaultWebProxy.Credentials = [Net.CredentialCache]::DefaultCredentials; " + script
    _, out, err = ps(exe, script)
    return out or ("no answer (" + (err[:40] or "?") + ")")


def reachable(status):
    """The network answered. 'TLS: certificate not trusted' counts: the server was reached, but
    Python's certificate store does not trust the chain (company TLS inspection, or on macOS the
    python.org build without its certificates installed)."""
    return (status.isdigit() and status != "407") or status.startswith("TLS")


def run_checks(root=None):
    """Runs every check, prints the summary, saves the JSON. Returns (report, saved path)."""
    print("Automation check - local tooling. Looking only; nothing is installed or changed.\n")
    report = {
        "check": "automation-local",
        "at": dt.datetime.now().isoformat(timespec="seconds"),
        "os": platform.system() + " " + platform.release(),
        "python": check_python(),
        "powershell": check_powershell(),
        "clis": check_clis(),
        "network": [],
    }
    exe = report["powershell"].get("exe") if report["powershell"].get("available") else None
    for label, url in ENDPOINTS:
        row = {"endpoint": label, "python": probe_python(url)}
        if exe:
            row["powershell"] = probe_powershell(exe, url)
        report["network"].append(row)

    # ---------------------------------------------------------------- summary
    pyi = report["python"]
    print(f"OS: {report['os']}    Python: {pyi['version']}")
    print("Python packages: " + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in pyi["packages"].items())
          + f"    pip mirror configured: {'yes' if pyi['pip_mirror_configured'] else 'no'}")
    psr = report["powershell"]
    if psr.get("available"):
        print(f"PowerShell {psr['version']}  language mode: {psr['language_mode']}  effective execution policy: {psr['effective_policy']}")
        for m, v in psr["modules"].items():
            print(f"  module {m:48s} {v or '-'}")
    else:
        print("PowerShell: not found")
    print("Command-line tools: " + ", ".join(f"{k}={'yes' if v else '-'}" for k, v in report["clis"].items()))
    print("\nNetwork (any HTTP code = reachable; 407 = proxy wants credentials;")
    print("         'TLS: certificate not trusted' = reached, but Python tools need the company CA configured):")
    print(f"  {'endpoint':42s} {'python':30s} {'powershell':28s}")
    for row in report["network"]:
        print(f"  {row['endpoint']:42s} {row['python']:30s} {row.get('powershell', '-'):28s}")

    # ---------------------------------------------------------------- verdict
    net = {r["endpoint"]: r for r in report["network"]}
    def ok(label):
        r = net[label]
        return reachable(r["python"]) or reachable(r.get("powershell", ""))
    has_pnp = bool(psr.get("modules", {}).get("PnP.PowerShell")) if psr.get("available") else False
    can_ps_scripts = psr.get("available") and psr.get("language_mode") == "FullLanguage" and \
        psr.get("effective_policy", "").lower() not in ("restricted", "allsigned")
    verdict = {
        "signin_endpoint_reachable": ok("Entra ID sign-in"),
        "graph_reachable": ok("Microsoft Graph"),
        "dataverse_reachable": ok("Dataverse discovery"),
        "package_install_possible": ok("PowerShell Gallery") or ok("PyPI (msal)") or ok("npm registry (CLI for Microsoft 365)"),
        "unsigned_ps_scripts_allowed": bool(can_ps_scripts),
        "pnp_installed": has_pnp,
    }
    report["verdict"] = verdict
    print("\nVerdict (local route): " + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in verdict.items()))
    print("Note: even with everything reachable, a script outside the browser must sign in through an app")
    print("registration in Entra ID. Whether one exists or may be requested is a question for IT, not for this check.")

    out_dir = Path(root or ROOT) / "_diagnostics"
    out_dir.mkdir(exist_ok=True)
    target = out_dir / f"automation-local-{dt.date.today().isoformat()}.json"
    target.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nSaved: _diagnostics/{target.name}")
    return report, target


def main():
    run_checks()
    if os.name == "nt" and sys.stdin and sys.stdin.isatty():
        input("\nPress Enter to close.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

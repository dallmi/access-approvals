"""patch_flow_package.py: swaps the definition in an exported flow package and keeps the rest.
The package below imitates the export layout; the real format is whatever the tenant exports.
Run with: python3 tests/test_patch_flow_package.py"""
import json
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "diagnostics" / "automation" / "scripts"))
import patch_flow_package as pfp  # noqa: E402

FLOW = "Microsoft.Flow/flows/0a1b2c3d/definition.json"


def make_export(path):
    old = {"name": "0a1b2c3d", "type": "Microsoft.Flow/flows",
           "properties": {"displayName": "Old", "definition": {"triggers": {"old": {}}, "actions": {}},
                          "connectionReferences": {"keep": {"id": "x"}}, "templateName": ""}}
    manifest = {"schema": "1.0", "resources": {"r1": {"type": "Microsoft.Flow/flows", "suggestedCreationType": "Update", "details": {"displayName": "Old"}}}}
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("manifest.json", json.dumps(manifest))
        z.writestr(FLOW, json.dumps(old))
        z.writestr("Microsoft.Flow/flows/manifest.json", "{}")
        z.writestr("Microsoft.Flow/flows/0a1b2c3d/apisMap.json", "{}")


def main():
    fails = 0
    with tempfile.TemporaryDirectory() as d:
        src, out = Path(d, "export.zip"), Path(d, "out.zip")
        make_export(src)
        pfp.patch(str(src), str(ROOT / "diagnostics/automation/flows/probe-minimal.json"), str(out))
        with zipfile.ZipFile(out) as z:
            names = sorted(z.namelist())
            flow = json.loads(z.read(FLOW))
            man = json.loads(z.read("manifest.json"))
        checks = [
            (names == sorted(["manifest.json", FLOW, "Microsoft.Flow/flows/manifest.json", "Microsoft.Flow/flows/0a1b2c3d/apisMap.json"]), "all files kept"),
            ("Compose_probe" in flow["properties"]["definition"]["actions"], "definition replaced"),
            (flow["properties"]["displayName"] == "ZZ Automation probe - minimal", "display name from the definition file"),
            (flow["properties"]["connectionReferences"] == {}, "connection references from the definition file"),
            (flow["properties"]["templateName"] == "", "other properties kept"),
            (man["resources"]["r1"]["details"]["displayName"] == "ZZ Automation probe - minimal", "manifest display name updated"),
            (man["resources"]["r1"]["suggestedCreationType"] == "New", "import suggests 'Create as new', never 'Update'"),
        ]
        bare = Path(d, "bare.json")
        bare.write_text(json.dumps({"triggers": {"t": {}}, "actions": {"a": {}}}))
        pfp.patch(str(src), str(bare), str(Path(d, "out2.zip")), name="Renamed")
        with zipfile.ZipFile(Path(d, "out2.zip")) as z:
            f2 = json.loads(z.read(FLOW))
        checks += [
            (f2["properties"]["connectionReferences"] == {"keep": {"id": "x"}}, "bare definition keeps connection references"),
            (f2["properties"]["displayName"] == "Renamed", "--name wins"),
        ]
    for good, msg in checks:
        print(("ok   " if good else "FAIL ") + msg)
        fails += not good
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())

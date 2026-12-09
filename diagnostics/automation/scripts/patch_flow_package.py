"""Put a flow definition into an exported flow package (.zip), ready for
"Import Package (Legacy)" in Power Automate. Python standard library only.

Why: the package format is not documented. Instead of guessing it, export a
throwaway flow of your own once (never a production flow) (My flows -> ... -> Export -> Package (.zip)); this script
keeps everything in that package and only swaps the flow's definition (and,
if given, its display name and connection references). The package format then
always matches what the tenant itself produces.

Usage:
  python patch_flow_package.py EXPORTED.zip DEFINITION.json OUT.zip [--name "Display name"]

DEFINITION.json is either a bare workflow definition ({"$schema": ..., "triggers": ...,
"actions": ...}) or {"definition": {...}, "connectionReferences": {...}, "displayName": "..."}
as in ../flows/*.json.
"""
import argparse
import json
import sys
import zipfile


def load_definition(path):
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    if "triggers" in doc and "actions" in doc:
        return {"definition": doc}
    if "definition" not in doc:
        raise SystemExit(f"{path}: neither a workflow definition nor an object with 'definition'")
    return doc


def patch(src, definition_path, out, name=None):
    new = load_definition(definition_path)
    display = name or new.get("displayName")
    patched = []
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            parts = info.filename.replace("\\", "/").split("/")
            if len(parts) == 4 and parts[0] == "Microsoft.Flow" and parts[1] == "flows" and parts[3] == "definition.json":
                doc = json.loads(data.decode("utf-8-sig"))
                props = doc.setdefault("properties", {})
                props["definition"] = new["definition"]
                if "connectionReferences" in new:
                    props["connectionReferences"] = new["connectionReferences"]
                if display:
                    props["displayName"] = display
                data = json.dumps(doc, indent=2).encode("utf-8")
                patched.append(info.filename)
            elif parts == ["manifest.json"]:
                # Suggest "Create as new" so an import cannot overwrite the flow the package came from.
                doc = json.loads(data.decode("utf-8-sig"))
                for res in (doc.get("resources") or {}).values():
                    if res.get("type") != "Microsoft.Flow/flows":
                        continue
                    if "suggestedCreationType" in res:
                        res["suggestedCreationType"] = "New"
                    if display and isinstance(res.get("details"), dict):
                        res["details"]["displayName"] = display
                data = json.dumps(doc, indent=2).encode("utf-8")
            zout.writestr(info, data)
    if len(patched) != 1:
        raise SystemExit(f"expected exactly one flow in the package, found {len(patched)}")
    return patched[0]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("package")
    ap.add_argument("definition")
    ap.add_argument("out")
    ap.add_argument("--name", help="new display name for the flow")
    a = ap.parse_args(argv)
    where = patch(a.package, a.definition, a.out, a.name)
    print(f"wrote {a.out} (definition replaced in {where})")
    print("Import: make.powerautomate.com -> My flows -> Import -> Import Package (Legacy)")
    print("IMPORTANT: set IMPORT SETUP to 'Create as new', never 'Update' - Update overwrites the exported flow.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

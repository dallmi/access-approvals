"""Build app/access-approvals.html from its sources.

    python3 scripts/build_app.py            # (re)build
    python3 scripts/build_app.py --check    # exit 1 if the built file is stale

Sources: app/src/shell.html (page with the marker line <!--APP-SCRIPT-->),
core/*.js in CORE_ORDER (pure modules, imports/exports stripped) and
app/src/*.js sorted by name. Everything ends up in one inline <script>.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "app" / "access-approvals.html"
MARKER = "<!--APP-SCRIPT-->\n"
# Every core module, after the modules it imports.
CORE_ORDER = ['util', 'xlsx', 'rowfilter', 'workflows', 'identity', 'directory', 'access', 'rules', 'recipients', 'escalation', 'replay', 'metrics', 'reminders', 'history', 'flowlog', 'digest', 'execute']
IMPORT_RE = re.compile(r"^import .* from '\./[a-z-]+\.js';$")
PLACEHOLDER = "const BUNDLED_WORKFLOWS = [];"


def read(path):
    return path.read_bytes().decode("utf-8")


def core_text(text):
    out = []
    for line in text.splitlines(keepends=True):
        if IMPORT_RE.match(line.rstrip("\r\n")):
            continue
        out.append(line[len("export "):] if line.startswith("export ") else line)
    return "".join(out)


def build(root=ROOT, src=None, core_order=None):
    root = Path(root)
    src = Path(src) if src else root / "app" / "src"
    shell = read(src / "shell.html")
    head, sep, tail = shell.partition(MARKER)
    if not sep:
        raise SystemExit("marker line <!--APP-SCRIPT--> missing in shell.html")
    parts = [head, "<script>\n"]
    order = CORE_ORDER if core_order is None else core_order
    if order:
        parts.append("'use strict';\n")  # modules are strict; keep the bundled core strict too
    for name in order:
        parts.append(core_text(read(root / "core" / (name + ".js"))))
    workflows = sorted((root / "workflows").glob("*.json")) if (root / "workflows").is_dir() else []
    for js in sorted(src.glob("*.js")):
        text = read(js)
        if js.name == "04-model.js" and workflows:
            if PLACEHOLDER not in text:
                raise SystemExit("workflows/*.json exist but app/src/04-model.js has no line '" + PLACEHOLDER + "'")
            data = [json.loads(read(w)) for w in workflows]
            text = text.replace(PLACEHOLDER, "const BUNDLED_WORKFLOWS = " + json.dumps(data, indent=2, ensure_ascii=False) + ";")
        parts.append(text)
    parts.append("</script>\n")
    parts.append(tail)
    return "".join(parts)


def main(argv):
    src = None
    if "--src" in argv:
        src = argv[argv.index("--src") + 1]
    built = build(ROOT, src)
    if "--check" in argv:
        if not TARGET.exists() or read(TARGET) != built:
            print("app/access-approvals.html is stale - run python3 scripts/build_app.py")
            return 1
        return 0
    TARGET.write_bytes(built.encode("utf-8"))
    print(f"wrote {TARGET.relative_to(ROOT)} ({len(built)} chars)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

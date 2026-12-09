# Access Approvals

A team tool for social-media spokesperson accounts. It shows which credential rotations are due, which access requests wait for approval and by whom, and whose access expires soon.

**It stores no passwords or secrets.** It reads exports from the source tools and keeps only the columns it needs.

Status: prototype. Diagnostic run in the real environment on 2026-12-09: the shared-folder mode (option B) works; see *Real environment* below.

## Install on the work machine

No git, no downloads: everything travels as **one file**, `install_access_approvals.py` (pure ASCII, Python standard library only, any Python 3.8+).

1. On GitHub, open [`install_access_approvals.py`](install_access_approvals.py) and click **Copy raw file** (the copy icon above the code).
2. On the work machine, paste it into an empty text file and save it as `install_access_approvals.py` **in the folder that should hold the tool** (check it is not saved as `.py.txt`).
3. Double-click the file. If double-clicking does not start Python, open the Anaconda Prompt, type `python `, drag the file into the window and press Enter.

   It creates `app\`, `diagnostics\`, `docs\`, `power-automate\`, `fallback-lists\` and `samples\` in that same folder - no paths to type. Add `--open` to also open the diagnostic in the browser; give a folder (`python install_access_approvals.py "C:\path\to\folder"`) to install somewhere else. An existing `README.md` that is not the tool's own is left alone; the tool's then goes to `README-access-approvals.md`.

Re-run it the same way to update. It never touches the tool's data (`events`, `imports`, `state`, `workspace.json`, `_diagnostics`).

The installer is generated: after changing any file, run `python3 scripts/build_installer.py`. The pre-commit hook refuses commits with an outdated installer.

## Next: Approval Desk

This prototype becomes the first workflow of the **Approval Desk**, one approval engine for many workflows. Design: [`docs/superpowers/specs/2026-12-09-approval-desk-design.md`](docs/superpowers/specs/2026-12-09-approval-desk-design.md). Plans and their order: [`docs/superpowers/plans/README.md`](docs/superpowers/plans/README.md).

## Folder structure

| Path | What |
|---|---|
| `diagnostics/environment-check.html` | **Run first.** Checks in the real environment whether the browser may use a synced folder, what the SharePoint preview can do, and what the exports look like (columns and types only, no values) |
| `diagnostics/automation/` | **Automation check.** How far SharePoint lists and Power Automate flows can be created by script here. Start with `python diagnostics\automation\scripts\run_automation_check.py` in the Anaconda Prompt: a guided run of about 30 minutes that ends in one result file. See its `README.md` |
| `app/access-approvals.html` | **The tool.** One HTML file with no external dependencies. Stores its data in a synced folder (option B) or, if SharePoint serves the page, in SharePoint lists (option A) |
| `power-automate/approval-flow.md` | Optional: approvals in Teams/Outlook via Power Automate, handed over through the folder or the lists (standard connectors only) |
| `power-automate/identity-stamp-flow.md` | **Required for the shared folder:** the flow that stamps every event and import file with the real SharePoint sign-in, the `stamps/` permissions and the first-admins file `stamps/_bootstrap.json` |
| `power-automate/reminder-flow.md` | Power Automate flow: weekday email from the digest (`state/digest.json` or list `AA_State`) |
| `fallback-lists/` | Fallback: Microsoft Lists + Power Automate, if the diagnostic shows that folder access is blocked |
| `docs/data-model.md` | Shared data model (fields, statuses, roles, files in the folder) |
| `samples/` | Invented sample exports (CSV with a title row and German dates, JSON, XLSX) for trying the import |
| `install_access_approvals.py` | **Copy-paste installer** for the work machine (generated, do not edit) |
| `scripts/build_installer.py` | Builds the installer from the project files; `--check` reports if it is outdated |
| `tests/` | Browser tests (Playwright) incl. a local stand-in for the SharePoint REST API — see `tests/README.md` |
| `scripts/check_public_safe.sh` | Blocks commits that contain organisation names, personal data or local paths. Activate once per clone: `git config core.hooksPath .githooks` |

## Try it now

Open `app/access-approvals.html` in Edge or Chrome and click **Open demo**. The demo uses invented data and nothing is saved. Good things to try:

- In the top right, set **You are → Lea Brunner**. Go to **Approvals** and tick **Waiting for me**. Open a request, then approve it, add a note and assign it.
- **Import:** drag a file from `samples/` onto the page. The import assistant recognises the columns.
- **Settings:** roles (who may approve what), people, thresholds, aliases, and **Workflows** (stages, grants, required approvals, version history, "Who could approve?").

## Where the data lives

The landing page offers three ways. The tool works the same in all of them; only the storage differs.

| Mode | When | What it needs |
|---|---|---|
| **Shared folder** (option B) | Default for the team | Edge/Chrome, a SharePoint folder synced with OneDrive |
| **SharePoint lists** (option A) | Only if SharePoint itself serves the HTML page (diagnostic Section 2 all PASS). The SharePoint preview does not (2026-12-09) | The page opened from SharePoint, edit rights on the site. The tool creates `AA_Events`, `AA_Imports`, `AA_State` on first connect |
| **Demo** | Trying it out | Nothing; nothing is saved |

The lists mode has two advantages: changes arrive within 15 seconds without OneDrive, and SharePoint records the real account behind every entry. Opened from disk, the page cannot reach the lists: the browser blocks it, and the tool says so.

## How the tool works

1. **Connect a folder.** Pick the SharePoint folder that is synced with OneDrive. The first time, the tool sets up `events/`, `imports/`, `state/` and `workspace.json`.
2. **Import.** Drag an export into the tool. On the first import of a source you map its columns once; after that the mapping is recognised automatically. Each import is saved as a separate snapshot. The tool always uses the latest snapshot and compares it with the previous one.
3. **Team actions** (notes, assignments, decisions, settings) are saved as one file per action. Existing files are never edited, so OneDrive cannot produce conflict copies.
4. **Other team members** see changes once OneDrive has synced them: measured 1 to 2.5 minutes (see *Real environment*), plus at most 15 seconds until the tool reads the folder again.
5. **Reminder data.** After every change the tool rewrites `state/digest.json`. The reminder flow reads that file.

### Approval logic

- A role may approve request types × platforms (`*` = all).
- Anyone who holds a matching role may decide.
- Nobody may decide on a request that concerns themselves.
- Optional four-eyes: Settings → *Approvals needed: 2*, or per stage in Settings › Workflows.
- **Alternatively via Power Automate:** Settings → *Approvals are decided: Via Power Automate*. The tool then shows *Send to approvers* and writes an event file. A flow starts a standard approval in Teams/Outlook and writes the result back; the tool shows it with names verified by the Microsoft 365 sign-in. See `power-automate/approval-flow.md`.
- A decision recorded in the tool is the team's record. **It must still be completed in the source tool.** The tool says so wherever a decision is made.

### Identity

"You are" is not a login. It only labels entries. **What counts is the real sign-in**, matched to a person by e-mail (spec 5.6):

- **Folder mode: the identity stamp flow.** A Power Automate flow (standard SharePoint connector) watches `events/` and `imports/` in the document library and writes, for every file, `stamps/<id>.json` with SharePoint's *Created By*, *Modified By*, times, version label and **a copy of the file's content** taken when the file was created (`power-automate/identity-stamp-flow.md`). A decision or configuration change counts only once its stamp exists and names a person in Settings. The tool takes the content from the stamp, so editing, replacing, copying or deleting a file in `events/` or `imports/` cannot undo it: a changed file is shown as *File changed after creation · original counts*, a copy under another name as invalid, a deleted file as missing while it still counts. Library versioning must be on. Expect 5 to 8 minutes (sync up, flow, sync down). Until then the tool shows the action as *Awaiting confirmation*.
- **`stamps/` permissions.** The folder has its own permissions: members read, only the flow's account (and the site owner) write. A site owner sets this without IT. Without it, anyone could forge a stamp.
- **First admins: `stamps/_bootstrap.json`.** Written by the site owner, never by the tool: `{ "admins": [{ "email": "anna.keller@example.com", "from": "…", "until": "…" }] }` (`from`/`until` optional; to remove an admin set `until`, never delete the entry). Only admins change the configuration (people, roles, rules, sources, workflows); everyone else sees Settings read-only. Without the file nobody is admin, and the tool shows a banner saying so.
- **Imports are stamped too.** Decisions are judged only against confirmed imports, and a member's decision on a request from their own import does not count (admins excepted).
- **Badges.** Every decision and every Activity row shows *Awaiting confirmation*, *Confirmed · e-mail*, *Name ≠ sign-in* (counted for the signed-in person, never the label), *Invalid: reason*, *File changed after creation · original counts*, or *Changed after creation* (a stamp without content: does not count). Deleted event files show up in Activity, since their stamps remain.
- **Setup order:** 1. the site owner creates the shared folder with the empty subfolders `events`, `imports`, `stamps`, `state` by hand; 2. builds the stamp flow and its copy for `imports/`; 3. turns on library versioning; 4. protects `stamps/`; 5. writes `stamps/_bootstrap.json`; 6. connect the folder in the tool (it initialises it: a folder without event files counts as new) and add the team with their e-mail addresses (required for anyone holding a role); 7. run the flow guide's test; 8. in Settings › Workflows, enter the flow accounts if approvals run via Power Automate. Events written before the flow existed are never stamped: they stay *Awaiting confirmation*; enter them again.
- **Lists mode** has SharePoint's author on every item instead of a stamp and preselects "You are" from the signed-in e-mail. The demo has no sign-in: everything counts there.

### Workflows (Settings › Workflows)

Per workflow: the stages with the roles that may decide (request type × platform), required approvals, separation-of-duty switches, approval mode, **Save as vN** (a new version; requests imported before keep theirs), the version history with a field-by-field diff, and **Who could approve?** for a current request. Read-only for non-admins. Only definition changes are versioned; role grants live on the roles, apply at once (also to requests in flight) and are audited in Activity.

## Tested (2026-12-08, Chromium, automated)

| What | Result |
|---|---|
| Demo: views, filters, sorting, approving, notes, assigning | works |
| Approval blocked for the wrong role, for a request about yourself and for a second decision by the same person | works |
| Folder mode: set up, add a person, 3 imports (CSV/Windows-1252/semicolon/title row, JSON, XLSX with Excel dates) | works |
| `digest.json` written with the right content | works |
| A second tab (second team member) on the same folder: same numbers, picks up notes automatically | works |
| Lists mode against a local imitation of the SharePoint REST API: create lists and columns, 3 imports (attachments), digest, second user with own sign-in, expired write token, paging, flow result as list item | works |
| Lists mode with the page opened from disk: clear message instead of an error | works |

The folder in these tests was simulated with the browser's internal storage, SharePoint with a local imitation of the endpoints the tool uses.

## Real environment (2026-12-09, diagnostic)

| What | Result |
|---|---|
| Company browser (Edge on Windows), page opened from the synced SharePoint folder | scripts run, local storage and IndexedDB work, folder access API available |
| Folder access (option B): pick, read, write, subfolder, timestamps, folder remembered after reload | works; first write in a new folder about 4 s, then under 0.5 s |
| Sync between two machines, both directions | works; delay 68 to 147 s (median 113 s). OneDrive delivers in batches: several events arrive at the same moment. No conflict copies |
| SharePoint preview (click on the file in SharePoint) | view only: sandboxed frame without its own origin, no storage, no folder access, no SharePoint data. Lists mode (option A) cannot run from there |
| Exports from the real source tools | still open: none available yet |
| Automation check: flows from files | works: a hand-built "flow factory" (standard connector *Power Automate Management*) creates flows from a definition; package import and solutions also available. See `diagnostics/automation/README.md` |
| Automation check: lists by script | works from the browser console with the user's own session (create list, column, item, update) |

## Open questions

1. **Diagnostic results:**
   - ~~Is folder access allowed in the company browser?~~ Yes (2026-12-09).
   - ~~How long does the sync take?~~ 1 to 2.5 minutes (2026-12-09).
   - What do the real exports look like?
2. **Source tools:** Which tools are there, and what does each one export?
3. **Where approvals happen:**
   - In the source tool: the tool reminds and documents.
   - In the tool itself: this creates a second record next to the source tool's.
4. **Who imports, and how often?** This sets "Source is stale after (days)".
5. **Numbers and intervals:**
   - How many accounts and spokespersons?
   - Which rotation intervals apply per platform?
   - The defaults are configurable: 90 days, X: 60 in the demo.
6. **Data classification:** May copies of the exports (only the mapped columns) be stored in the SharePoint folder?

# Access Approvals – fallback: Microsoft Lists + Power Automate

Use this package only if the single-file HTML tool cannot be used (for example because the browser may not access a synced folder). It rebuilds the same data model (`../docs/data-model.md`) in SharePoint lists and automates import, approvals and reminders with Power Automate.

**No passwords or secrets are ever stored** – only metadata (who, which account, which dates, which status). Nothing connects to the source tools; data arrives as manual CSV/XLSX/JSON exports.

Everything works with standard end-user rights: member or owner of one SharePoint site, standard connectors in the default Power Automate environment. No app registration, no admin-only features (no site scripts, PnP provisioning or solutions), no premium connectors.

## Contents

| Path | What it is |
|---|---|
| `provision-lists.js` | Paste into the browser console on the SharePoint site. Creates all lists, columns, indexes, default views, the `AA_Imports` library and seed data. Safe to re-run. |
| `excel-template/` | Alternative without the console: `AA_Rotations.xlsx`, `AA_Requests.xlsx`, `AA_Access.xlsx` + `HOWTO.md` (Lists → New list → From Excel). |
| `formatting/` | JSON for *Format this column → Advanced mode* and *Format current view → Advanced mode*. |
| `power-automate/` | Build guides for the three flows (A import, B approval, C reminder), the Office Script `office-script-normalize.ts` and the helper workbook `_parser.xlsx`. |

## Setup order

| # | Step | Time | Permission needed |
|---|---|---|---|
| 1 | Pick or create the SharePoint site (a team site of the communications team). | 5 min | Site member (Edit) is enough; creating a new team site may be restricted by policy. |
| 2 | Run `provision-lists.js` in the console **or** follow `excel-template/HOWTO.md`. | 5 min (script) / 60–90 min (Excel + manual lists) | Edit (contains *Manage Lists*) or Full control on the site. |
| 3 | Fill `AA_People` (name, e-mail, roles); check `AA_Roles` and `AA_Settings` (especially the `source.*` mappings – see Flow A, step 0.4). | 15 min | Edit |
| 4 | Apply formatting: `due-date-column.json` on *Next due* (`AA_Rotations`) and *Expires at* (`AA_Access`); `request-status-pill.json` on *Status* (`AA_Requests`); `view-overdue-rotations.json` / `view-expired-access.json` as view formatting. | 10 min | Edit (formatting a column/view in the default view needs list edit rights) |
| 5 | Save the Office Script and upload `_parser.xlsx` (Flow A, section 0). | 10 min | Excel on the web with the **Automate** tab |
| 6 | Build **Flow A – Import** (`power-automate/flow-a-import.md`) and test with a small export. | 60–75 min | Power Automate (included in Microsoft 365), connectors SharePoint, Excel Online (Business), Office 365 Outlook |
| 7 | Build **Flow B – Approval** (`flow-b-approval.md`) and test with one row. | 45–60 min | + Approvals connector |
| 8 | Build **Flow C – Reminder** (`flow-c-reminder.md`) and test manually. | 45 min | SharePoint, Office 365 Outlook |
| 9 | Add a co-owner to all three flows; share the site with the team. | 10 min | Flow owner; site owner for sharing |

Total: about **4–5 hours** the first time (Copilot prompts in each guide can shorten the flow building, but every expression still has to be checked).

### Applying the formatting
- Column: open the list → column header → **Column settings → Format this column → Advanced mode** → paste the file content → **Save**.
- View: **Switch view options (top right) → Format current view → Advanced mode** → paste → **Save**.
- `due-date-column.json` uses `@currentField`, so it works on any date column. Colours: overdue red `#BD000C` on `#FBE6E7`, ≤ 7 days amber `#8A6A00` on `#FDF6E3`, ≤ 30 days blue `#0C7EC6` on `#E5F1F8`, otherwise green `#6F7A1A` on `#F0F2E6`. The 7/30-day limits are fixed in the JSON (SharePoint formatting cannot read `AA_Settings`); edit `604800000` (7 days in ms) and `2592000000` (30 days) if the settings change.
- The view files use SharePoint's built-in row class `sp-field-severity--blocked` (light red row). View formatting can only add predefined classes, not free colours, without rebuilding the whole row.

## Mapping to the data model

| data-model.md | Lists |
|---|---|
| Rotation / Request / Access fields | Same internal column names (`account`, `nextDue`, `requestedAt`, `status` …) in `AA_Rotations`, `AA_Requests`, `AA_Access` |
| Item keys `rot:/req:/acc:<sourceId>:…` | Column `ItemKey` (unique, indexed) – built by the Office Script with the same rules (lowercased account key, aliases applied) |
| "latest import of every source" | Column `inLatestImport`: rows missing from the newest export are set to *No* (never deleted) |
| Person / Role / Settings / Alias | `AA_People`, `AA_Roles`, `AA_Settings` (key/value), `AA_Aliases` |
| Source (mapping, dateFormat, statusMap) | `AA_Settings` rows `source.rotation`, `source.request`, `source.access` (JSON) – one source per kind |
| Import snapshot metadata | `AA_ImportLog` |
| `note_added` | `AA_Notes` (`ItemKey`, `noteText`, `authorName`, built-in *Created*) |
| `decision_recorded` | `AA_Decisions` (+ `mirroredInSource`) |
| `item_assigned` | Column `assignedTo` on the three record lists |
| Digest (`state/digest.json`) | Not needed – Flow C reads the lists directly |

Columns added for the flows only: `Title` (shown as *Label*), `sourceName`, `lastImportedAt`, `inLatestImport` (all record lists), `approvalState` (`AA_Requests`).

## Known limits

- **More moving parts than the HTML tool.** The HTML tool imports a file directly in the browser. Here every import goes through a pipeline: file drop → polling trigger (1–5 min delay) → Office Script → row-by-row upsert → log. Each part can fail separately (DLP policy, connector outage, changed column names, protected workbook), and someone has to look at `AA_ImportLog` and the flow run history.
- **Volume.** Built for hundreds of rows per export, not tens of thousands: about 4 flow actions per row against a daily allowance of roughly 6,000 requests per user on Microsoft 365 licences; 1,600 Office Script runs per user per day; 5,000 rows per list read.
- **CSV** must be UTF-8; JSON must be flat records. See Flow A, *Honest limits*.
- **One source per kind.** The HTML tool can hold several sources of the same kind; this package uses one folder (and one mapping) per kind. A second source would need its own folder, mapping row and `sourceId`.
- **Decisions do not flow back to the source tool.** Every approval must be entered there by hand (`mirroredInSource` tracks it).
- **Ownership.** Flows run under the creator's connections; mails and approvals are sent in that person's name. Add a co-owner; if the creator leaves, connections must be re-created.
- **DLP.** Any of the connectors (SharePoint, Excel Online (Business), Approvals, Office 365 Outlook) may be blocked or not combinable in your environment. This is only visible when saving or running a flow.
- **Approvals** need the default environment's Dataverse database, which Microsoft provisions automatically on first use – unless the organisation has turned that off.
- **Console script.** Some organisations disable the browser developer tools. Then use the Excel route. The script logs everything it does and never deletes; if it stops halfway, run it again.
- **Not included (deferred):** a Power Apps front end, per-item note entry outside the list form, stale-source alerts.

## Comparison with the HTML tool (in one paragraph)

Both store the same records under the same field names, so either can be used and switched later. The HTML tool reads an export file directly and works offline in the browser – fewer components, nothing to maintain beyond the file. This fallback trades that for things the browser cannot do on its own: scheduled e-mails, approvals in Outlook/Teams and a list the whole team can open without the tool. The price is an import pipeline that must be built, owned and monitored, and the vulnerability to connector policies outside the team's control.

# Approval Desk — Design

Status: approved 2026-12-09 (incl. verified identity, 5.6). Supersedes nothing; extends `docs/data-model.md`.

## 1. Intent

The communications function approves a lot of work: press releases, speeches, campaign packages, access to spokesperson social accounts. Today most of it runs through e-mail: long review cycles, many hand-offs, unclear versions, approval records that go missing. This is the biggest pain point the function names.

**Approval Desk** is one approval workflow engine with one audit trail, on which many concrete approval workflows run. The first workflow already exists as a prototype (Access Approvals: credential rotations and access requests for spokesperson accounts). The second is a content approval (a press release as the first example). Long term the engine is the approval layer of a larger set of AI-assisted communications workflows.

Why build it in-house: it has to run inside the organisation's restrictions (managed browsers, standard Power Automate connectors only, no IT project for the PoC). A working tool that runs inside those restrictions is the strongest argument in a build-or-buy decision.

Why now: a proof of concept is due in the first quarter of 2027. It must convince senior leaders with a strong concept and a working tool, without IT involvement.

## 2. Goals, non-goals, anti-goals

**Goals**

1. One engine, many workflows. A new workflow is a **configuration** (record types, fields, stages, routing rules), not new code.
2. Two workflows run on the engine for the PoC: Access Approvals (existing behaviour preserved) and a content approval (press release).
3. Storage is replaceable. Today: synced SharePoint folder or SharePoint lists. Later: a database behind a server. Moving is a new storage adapter, nothing else.
4. Agent-ready. Every action a person can take in the UI is a named command. An MCP server (Model Context Protocol, the open standard through which AI agents call tools) exposes those commands. The PoC shows an agent driving a workflow against demo data.
5. Configurable without code. An admin sets, per workflow and in the UI, which roles may approve which stage, how many approvals a stage needs (four-eyes), and the separation-of-duty rules. Only admins may change configuration.
6. Measurable. Cycle time, review rounds, hand-offs and time per stage come out of the event log without extra work. These are the benefit measures the PoC must report.

**Non-goals (PoC)**

- Building AI features (content gap detection, adaptation, drafting). The engine offers a hook where an external AI step writes its findings back; it does not contain the AI.
- Editing documents. Documents stay in SharePoint; the engine links to them.
- A production server or database. Prepared for, not built.
- Replacing the source tools of mirrored workflows (see 5.2).

**Anti-goals** (a failure even if it works)

- Two places that decide who may approve. Rules live in exactly one place, the core, and every entry point goes through it.
- A configuration change by someone who is not an admin taking effect.
- An approval or configuration change that counts without the real sign-in of the person behind it.
- An agent approving. Agents may submit, comment, flag, query and remind; only people decide.
- Anything that needs IT to install, a premium licence, or a non-standard connector for the PoC.
- An approval that cannot be tied to the exact version it approved.
- Losing existing Access Approvals data: existing event and import files must replay unchanged.

## 3. Constraints

- Runs in Edge/Chrome as **one HTML file**, no external requests, no runtime dependencies. Storage modes as today: synced folder (File System Access API), SharePoint lists (REST, only when SharePoint serves the page), demo (memory).
- Power Automate: standard connectors only (SharePoint, Approvals, Outlook/Teams). Hand-off through files or list items, as `power-automate/approval-flow.md` does today.
- Delivery to the work machine: the copy-paste installer (`install_access_approvals.py`, pure ASCII, Python 3.8 stdlib). Renamed with the project (section 9).
- Public repository: no organisation name, no real person data, no infrastructure identifiers, no local paths (`scripts/check_public_safe.sh`). Photos and screenshots stay in ignored `pictures/` folders.
- No passwords or secrets, ever. Access Approvals stores metadata only; content workflows store links and version labels, not document content.
- The MCP server is a demo shell. It runs locally with demo data or a local folder; inside the organisation, agents are not expected to reach it.

## 4. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| 1 | Keep one HTML file, tidy core/UI/storage inside it | Fastest; but rules live in the page, so an MCP or API server would re-implement them: two rule engines | Rejected |
| 2 | **Shared core module, several shells** | One source of rules for UI, agents and a later server; storage swap is an adapter. Needs a build step that bundles core + UI into one HTML (no packages needed), and a refactor of the existing app | **Chosen** |
| 3 | Pure Power Platform (Lists, Power Automate, Power Apps) | Familiar to IT, no code to maintain; logic scattered across flows, hard to test, possible premium licences, agents only via Copilot Studio, and nothing an external vendor could not also build | Rejected; the existing `fallback-lists/` stays as an emergency path for Access Approvals only |

Also rejected: a Python core (the UI must run in the browser).

## 5. Architecture

```
                 ┌────────────────────────── core (plain JS, no DOM, no I/O) ──────────────────────────┐
                 │ workflow definitions · commands → validate → events · replay events → state · metrics │
                 └──────────────────────────────────────────────────────────────────────────────────────┘
 shells:            browser UI (bundled to one HTML)     MCP server (Node, stdio, demo)     later: API server
 storage adapters:  demo · folder (FS Access API) · SharePoint lists · folder (Node fs)     later: Postgres
 integrations:      Power Automate (approvals, reminders) via event files/items · external AI step via event files
```

### 5.1 Core

Plain JavaScript (ES modules) with no DOM access and no I/O. Runs unchanged in the browser and in Node.

- `defineWorkflow(config)` — validates a workflow definition.
- `replay(events, imports, workflows) → state` — the only way state is built. **Validates every event against the rules as of its time**; an event that breaks a rule (e.g. a decision by someone without the role, a decision on an outdated version) is kept in the log, marked invalid, ignored for state, and shown in Activity. This closes the gap in the current prototype, where `canDecide` is enforced only by the UI.
  - *Builder's call, decided:* "as of its time" means the roles, people and workflow definition that the log holds up to that event, and for mirrored items the import snapshot that was latest at that event's time (imports carry `importedAt`, so this is a lookup, not a rebuild). Parity in step 1 means: every event that passes the checks replays exactly as today; events that fail are the only difference and are listed. As far as known, only demo and test data exist so far, so no real log is expected to contain failing events.
- `execute(state, actor, command) → events[] | error` — validates a command and returns the events to write. Shells write them through a storage adapter. The core never writes.
- `metrics(state) → {...}` — cycle time per item, per stage, rounds, hand-offs; aggregated per workflow and period.
- `digest(state) → {...}` — replaces today's `buildDigest`, per workflow.

### 5.2 Two kinds of workflow

| | **Mirrored** (Access Approvals) | **Native** (content approval) |
|---|---|---|
| Where items are born | In a source tool; imported from exports | In Approval Desk (`submit`) |
| System of record for the decision | The source tool; Approval Desk documents and reminds | Approval Desk |
| Versions | None | Every submission and re-submission is a version |
| Stages | One (decide) | One or more, in order |

The core supports both through the workflow definition (`origin: "mirrored" | "native"`). Mirrored workflows keep today's import, mapping, snapshot and diff logic.

### 5.3 Workflow definition (sketch)

```json
{
  "id": "press-release",
  "name": "Press release",
  "origin": "native",
  "fields": [
    { "key": "title", "type": "text", "required": true },
    { "key": "audience", "type": "choice", "options": ["External", "Internal", "Both"] },
    { "key": "division", "type": "choice", "options": ["Global Wealth Management", "Investment Bank", "Asset Management", "Personal & Corporate Banking", "Group Functions"] },
    { "key": "document", "type": "link", "required": true },
    { "key": "publishBy", "type": "date" }
  ],
  "stages": [
    { "id": "content", "name": "Content review", "roles": ["comms-lead"], "required": 1 },
    { "id": "legal", "name": "Legal & compliance", "roles": ["legal"], "required": 1, "when": { "audience": ["External", "Both"] } },
    { "id": "signoff", "name": "Final sign-off", "roles": ["head-of-comms"], "required": 1 }
  ],
  "reapproval": "restart-from-first-stage",
  "remindAfterDays": 2
}
```

**Where definitions live** (decided): default definitions ship as JSON in `workflows/` and are bundled into the app. A `workflow_upsert` event overrides a bundled definition with the same id, so definitions are versioned in the log; the settings UI may edit them. Each item pins the definition version current at its submission (mirrored items: at the import), so a later change never invalidates items or decisions in flight. Roles and people are one shared registry; a role grants rights **per workflow** with field matches (`{ workflow, match: { field: [values] | "*" } }`). The existing Access Approvals roles (request type × platform) migrate to this form on replay.

Access Approvals becomes a definition with `origin: "mirrored"`, its three record kinds (rotation, request, access) and one decide stage whose routing uses the existing role matrix (request type × platform). The role matrix generalises to: a role matches an item when every listed field matches (`*` = any).

### 5.4 Native items, versions, re-approval

- `submit` creates an item and version 1. A version holds: document link, the SharePoint version label the submitter states or the UI reads, an optional note, who and when.
- Every decision event carries `itemKey`, `version`, `stage`. A decision counts only for the version it names.
- `add_version` creates version n+1. Effect is set by `reapproval`: `restart-from-first-stage` (default) or `restart-current-stage`. Earlier decisions stay in the log, marked as belonging to the old version.
- **Separation of duties** (agreed, default for every workflow, each rule switchable per workflow by an admin):
  - the submitter may not approve their own item at any stage;
  - one person may not approve two stages of the same version;
  - `required: 2` means two different people (four-eyes);
  - for mirrored Access Approvals items, as today: nobody decides on a request about themselves (`requestedFor`, `requestedBy`).
- A rejection returns the item to the submitter; a new version re-enters as above.
- **Power Automate per stage** (decided): `send_to_flow` works for native items too. `approval_requested` and `approval_completed` gain `version` and `stage`. A result that names an older version than the current one is recorded but does not count (shown as "arrived after a new version"). A flow result counts as the decisions of the people in its `responses`, whose identity Microsoft 365 verified; the flow itself is not a decider. `approval-flow.md` gets the two fields in both variants.
- Stage entry and exit are derived from events, so time per stage and rounds per item need no extra recording.

### 5.5 Configuration and admins

**What an admin configures in the UI** (Settings → Workflows), per workflow:

```
 Workflows                      Press release                                  v4 · changed 2026-12-08 by Admin
 ─────────────                  ───────────────────────────────────────────────────────────────────────────
 ▸ Access Approvals             Fields      title* · audience · division · document* · publishBy      [edit]
 ▸ Press release                Stages      1  Content review      roles: Comms lead           needs 1   [↑↓ ✎]
 + New workflow                             2  Legal & compliance  roles: Legal                needs 1   only if audience ∈ External, Both
                                            3  Final sign-off      roles: Head of comms        needs 2   (four-eyes)
                                Rules       ☑ submitter may not approve   ☑ one stage per person per version
                                            Re-approval on new version: restart from stage 1 ▾   Remind after: 2 days
                                Check       "Who could approve?"  → sample item → shows the people per stage
                                            [Save as v5]   (applies to new items; items in flight keep v4)
```

For Access Approvals the same screen shows its one decide stage with the role matrix (request type × platform), required approvals, and the self-decision rule. Today's global `requiredApprovals` and `approvalMode` move into the workflow definition.

**Admin rights.**
- A built-in role `admin`. Only actors holding it may write configuration events: `workflow_upsert`, `role_upsert`/`role_remove`, `person_upsert`/`person_remove`, `settings_set`, `source_upsert`/`source_remove`, `alias_*`.
- The core enforces this on write (`execute`) and on read (`replay`): a configuration event from a non-admin is kept, marked invalid, ignored and shown in Activity. The UI hides configuration screens from non-admins.
- Bootstrap: whoever initialises a workspace becomes the first admin (`workspace_initialized` event). Existing demo workspaces: the first person in the log becomes admin on migration.
- The last admin cannot be removed.
- Every configuration change is a new definition version with author and time, visible as a history with a diff per workflow.

### 5.6 Verified identity (decided 2026-12-09)

**Every decision and every configuration change must carry the real sign-in of the person who made it.** "You are" is a label for display, never the basis of an approval or an admin right. This is required for audit and to prevent misuse.

- **SharePoint lists are the operating mode from the start.** SharePoint fills *Created By* (`Author`) on every item. The lists adapter already reads it (`event.account`). The core treats `account` (the e-mail of the SharePoint author) as the actor identity and matches it to a person by e-mail. A `decide` or configuration event counts only if its SharePoint author is a person holding the required role (or admin); `by`/"You are" is ignored for this check.
- **Decisions through Power Automate** are verified by the Microsoft 365 sign-in of each responder (Approvals connector). The flow writes the result; the decisions counted are the responders', matched by e-mail. Valid in every storage mode.
- **Synced folder** stays for demo, offline viewing, imports, notes and comments. In folder mode a decision or configuration change made in the page does **not** count; the page offers "Send to approvers" (Power Automate) instead and says why. Configuration in folder mode is read-only.
- **Demo mode** is unchanged (no identity, nothing saved).
- **Later server:** its own sign-in, same rule.
- People need an e-mail address to decide or administer; the settings screen enforces it.

**Risk and fallback.** Lists mode only works if SharePoint serves the HTML page as a page (open diagnostic point, Section 2). Delivery step 0 runs the diagnostic first. If SharePoint does not serve the page, the operating path is: folder mode for viewing and submitting, **all decisions through Power Automate** (verified), and configuration changes only valid when the event file's SharePoint author is an admin, checked by a small flow that writes a verification event (`identity_verified`, with the author e-mail from the file's *Created By*). The design of that flow is decided only if the diagnostic requires it.

### 5.7 Commands (shared by UI and MCP)

| Command | Who | Effect |
|---|---|---|
| `list_workflows` | anyone | definitions |
| `list_items` (filters: workflow, stage, status, waiting for actor, overdue) | anyone | items |
| `get_item` | anyone | item, versions, stage history, decisions, comments, flags |
| `my_queue` | anyone | items where the actor may decide now |
| `submit` | person or agent | new native item, version 1 |
| `add_version` | person or agent | new version, re-approval |
| `decide` (approve / reject, comment) | **person only** | decision on current version and stage |
| `comment` | person or agent | comment on item or version |
| `assign` | person | assign item to a person |
| `send_to_flow` | person | hand the current stage to Power Automate (existing `approval_requested`) |
| `add_flag` | agent / external step | finding on a version (e.g. "missing disclaimer"), shown to reviewers |
| `remind` | person or agent | reminder event; the reminder flow sends it |
| `import` | person | mirrored workflows only, as today |
| `metrics` | anyone | measures from 5.1 |
| configuration (people, roles, settings, workflows) | **admin person only** | `*_upsert` events, see 5.5 |

Actor: `{ id, name, email, kind: "person" | "agent" | "flow" }`. In lists mode the identity is the SharePoint account (5.6); "You are" only preselects the display name. In the MCP server, a configured agent identity acting for a named person; `decide` is refused for `kind: "agent"`.

### 5.8 Events

All existing event types stay valid and replay as before. New types: `workflow_upsert`, `item_submitted`, `version_added`, `stage_decision` (or `decision_recorded` with `version` and `stage`; builder's choice, as long as old files replay), `comment_added`, `flag_added`, `reminder_sent`. Event shape unchanged: `{ id, type, at, by, actor?, payload }`. Files stay write-once.

**Storage names do not change with the rename** (decided): `AA_Events`, `AA_Imports`, `AA_State`, the `aa_me` key, `workspace.json` and the folder layout stay as they are, so existing data and flows keep working. Only files, repository and titles are renamed.

### 5.9 Storage adapter interface

The existing `DemoStore`, `FolderStore`, `ListStore` already share most of this. Formalise it:

```
readAll() → { events, imports }      readSince(cursor) → { events, imports, cursor }
writeEvent(e)                        writeImport(i)        writeDigest(d)
info() → { kind, shared, identity? }
```

A future server adapter implements the same interface over HTTP; a database lives behind that server, never in the browser.

### 5.10 MCP server (demo shell)

Node, stdio transport, one tool per command in 5.7, using the official MCP SDK. Storage: a local folder in the same layout as the synced folder, so the browser UI (folder mode) and the agent work on the same data side by side. Ships with a demo dataset for both workflows. Not part of the installer.

### 5.11 Metrics

From the event log, per workflow and period: days from submission to final approval, number of versions (review rounds), number of distinct people acting per item (hand-offs), time per stage, share approved without re-submission, open items by age. Shown in an Overview per workflow and included in the digest.

**Reminders** (decided): no new flow. `digest.json` keeps every field it has today (the existing weekday flow keeps working unchanged) and gains a `workflows` section with, per native workflow, the items waiting per stage with approver e-mails and age. The `remind` command writes a `reminder_sent` event and puts the item into a `reminders` list in the digest; `reminder-flow.md` gets an optional step that mails that list. An event-triggered reminder flow is out of scope for the PoC. Baseline comparison (today's e-mail process) is entered manually as reference values.

## 6. Packaging and build

- Source: `core/` (ES modules), `ui/` (HTML, CSS, JS), `workflows/` (JSON definitions), `mcp/` (Node server).
- `scripts/build_app.py` concatenates core + UI + default workflows into `app/approval-desk.html` (one file, no external requests). Python stdlib, so it runs wherever the installer is built.
- The installer embeds the built HTML as today; the pre-commit hook refuses an outdated build, as it does for the installer.
- Tests: core with `node --test` (no packages); UI with the existing Playwright suite and SharePoint stand-in; MCP server with a scripted client against the demo folder.

## 7. Delivery steps

0. **Diagnostic in the real environment** (the existing `diagnostics/environment-check.html`): does SharePoint serve the page, may the page call the lists REST API, does folder access work. Decides between lists mode and the Power Automate fallback in 5.6.
1. **Core extraction, parity.** Core + adapters + UI shell, Access Approvals as the first definition. All existing tests pass; existing event/import files replay identically. Add replay-time validation. Only demo and test data exist so far (confirmed), so no migration run on real data is needed.
2. **Verified identity, configuration and admins.** Actor identity from the SharePoint author (5.6), admin role, configuration UI per workflow, definition versions with history, separation-of-duty switches. Tests against the SharePoint stand-in with several signed-in users, including a non-admin writing a configuration event and a person deciding under another person's "You are" name.
3. **Native workflows.** Submit, versions, stages, re-approval, comments, flags; press-release definition with demo data; per-workflow navigation in the UI.
4. **Metrics** in the UI and digest.
5. **MCP server** with demo data; a short scripted demo: an agent submits a release, a person approves stage 1 in the UI, the agent adds a version, approvals restart.
6. **Rename** (section 9) and update docs, installer, diagnostic text.

Each step ends with a working tool.

## 8. Left to the builder

- Module layout inside `core/`, bundling details, naming of new event types (within 5.8).
- UI layout for native items; follow `00-design-system` (white dominant, greys for layout, red/bronze only as accents).
- How the browser reads a SharePoint version label (typed by the submitter is acceptable for the PoC).
- Demo data content (synthetic names, `example.com` addresses).

## 9. Rename

Project, repository and folder become **approval-desk**; the tool title becomes "Approval Desk"; "Access Approvals" stays the name of the first workflow. Touches: GitHub repository name (GitHub redirects the old URL), local folder, `app/` file name, installer name and target folder, README, docs, and the inventory entries outside the repo. Done as delivery step 6 so earlier steps keep working paths.

## 10. Open points

- Real press-release process (who submits, which stages, where the back-and-forth happens). The PoC definition in 5.3 is an assumption until then; it is configuration, so it can change without code.
- Diagnostic in the real environment (still open from the prototype): folder access, sync time, whether SharePoint serves the page.

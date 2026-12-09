# Approval Desk — Plan 1: Core, Verified Identity, Configuration

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Access Approvals prototype into the Approval Desk core: one rule engine shared by every entry point, decisions and configuration that count only with a verified sign-in, and per-workflow configuration that only admins can change.

**Architecture:** The app's logic moves into plain ES modules under `core/` (no DOM, no I/O, `now` passed in). The browser UI is split into source files and bundled back into one HTML file by a Python build script. Identity comes from stamp files that a Power Automate flow writes into a protected `stamps/` folder; the core validates every event on replay.

**Tech Stack:** Plain JavaScript (ES2020 modules), Node 22 `node:test` for core tests, Playwright (Chromium) for UI tests, Python 3 stdlib for the build, Power Automate standard SharePoint connector.

**Spec:** `docs/superpowers/specs/2026-12-09-approval-desk-design.md` (sections 5.1–5.9 and delivery steps 1–2). Later plans: 2 native workflows and metrics (steps 3–4), 3 MCP demo (step 5), 4 rename (step 6).

## Global Constraints

- The built app is **one HTML file** with no external requests and no runtime dependencies; it must work opened from disk (`file://`) in Edge/Chrome.
- Core modules: no DOM, no `fetch`, no `Date.now()`/`new Date()` without argument, no `Math.random` — time comes in as `now: Date`, ids from the caller.
- Every new `core/*.js` file is appended to `CORE_ORDER` in `scripts/build_app.py`, after the files it imports.
- Bundling convention (the build relies on it): core files use only named `export function`/`export const` and relative `import { a, b } from './x.js'`; no default exports, no `export { }` lists, no name used twice across `core/`.
- Existing event and import files must replay; existing event types keep their meaning. Storage names (`events/`, `imports/`, `state/`, `workspace.json`, `AA_*` lists, `aa_me`) do not change.
- Public repository: no organisation name, no real person data, no infrastructure ids, no local paths. Synthetic people only (`example.com`). Every commit passes `scripts/check_public_safe.sh --staged` (pre-commit hook).
- Generated files are committed and checked: `app/access-approvals.html` (by `scripts/build_app.py --check`) and `install_access_approvals.py` (by `scripts/build_installer.py --check`). Rebuild both after any change to their inputs.
- UI follows the corporate design system already used by the app (white dominant, warm greys, red/bronze accents only).
- Copy in the UI is English.

## Review Focus

1. **Stamp and event arrive out of order** (OneDrive delivers in batches): a stamp read before its event file, or an event read minutes before its stamp, must resolve to the same final state once both are present. → test in Task 5.
2. **E-mail casing and whitespace** (`Anna.Keller@example.com ` in a person record vs `anna.keller@example.com` in a stamp) must match. → test in Task 5.
3. **Client clock is not trusted for rule time**: an event whose `at` is backdated to a time when its author still held a role must be judged at the stamp's server time `created`. → test in Task 6.
4. **The import behind a mirrored request changes after a decision** (`requestedFor` later names the decider): the decision is judged against the import that was latest at decision time and stays valid. → test in Task 6.
5. **Admin lock-out**: removing the role from the last admin, or a non-admin's configuration event arriving before an admin's, must neither leave the workspace without an admin nor let the non-admin change count. → test in Task 7.

---

### Task 1: Split the app into sources and a byte-identical build

**Files:**
- Create: `app/src/shell.html` (lines 1–126 and 1627–end of today's `app/access-approvals.html`, with the marker line `<!--APP-SCRIPT-->` where the `<script>` block was)
- Create: `app/src/01-util.js`, `02-parse.js`, `03-stores.js`, `04-model.js`, `05-ui.js`, `06-main.js` (today's script, lines 128–1625, cut at the existing `/* ===` section comments, unchanged)
- Create: `scripts/build_app.py`
- Create: `tests/test_build.py`
- Modify: `.githooks/pre-commit` (run `python3 "$ROOT/scripts/build_app.py" --check || exit 1` before the installer check)
- Modify: `scripts/build_installer.py` (`EXCLUDE` gains `"app/src"`)

**Interfaces:**
- Produces: `python3 scripts/build_app.py` writes `app/access-approvals.html`; `--check` exits 1 with `app/access-approvals.html is stale - run python3 scripts/build_app.py` when the output differs. Bundle order: `shell.html` up to the marker, `<script>`, then `core/*.js` in the order listed in `CORE_ORDER` (empty in this task), then `app/src/*.js` sorted by name, then `</script>`, then the rest of the shell. For core files the build removes lines matching `^import .* from '\./[a-z-]+\.js';$` and the prefix `export ` at line start. It also replaces the line `const BUNDLED_WORKFLOWS = [];` in `04-model.js` with the JSON of every file in `workflows/*.json` (sorted), from Task 4 on.

- [ ] **Step 1:** Write `tests/test_build.py`: `test_build_is_byte_identical_to_prototype` builds into a temp path and compares with `git show HEAD:app/access-approvals.html`; `test_check_detects_stale` appends a comment to a copy of `05-ui.js` via a temp source dir and expects exit code 1.
- [ ] **Step 2:** Run `python3 tests/test_build.py` — expect FAIL (no build script).
- [ ] **Step 3:** Split the file and implement `scripts/build_app.py` (`build(src_root: Path) -> str`, `main(argv)` with `--check` and optional `--src` for the test).
- [ ] **Step 4:** Run `python3 tests/test_build.py` and `cd tests && npm test` — expect PASS, `ERRORS: none` in every browser test.
- [ ] **Step 5:** Commit: `Build the app from sources; byte-identical to the prototype`.

### Task 2: Golden reference of today's behaviour

**Files:**
- Create: `tests/golden/capture.js`, `tests/golden/demo.json`
- Modify: `app/src/06-main.js` (expose `window.__aa = { replay, derive, buildDigest, data }` only when `location.hash === '#golden'`)

**Interfaces:**
- Produces: `tests/golden/demo.json` = `{ now: "2026-12-09T09:00:00.000Z", events: [...], imports: [...], view: { rotations, requests, access, sources, diffs }, digest }` — `view` with the `byKey` map and `src`/`imports` objects stripped, items reduced to `{ key, kind, bucket, daysLeft, age, due, local, assigned: name|null, notesCount, roles: [ids] }`. Later tasks compare against this file.

- [ ] **Step 1:** Write `capture.js`: Playwright, `page.clock.install({ time: new Date('2026-12-09T09:00:00Z') })`, `addInitScript` replacing `Math.random` with the seeded generator from `buildDemo` (seed 7), open `file://…/access-approvals.html#golden`, click demo, approve one request as Lea and add one note (as `app.test.js` does), then dump the JSON above.
- [ ] **Step 2:** Run `node tests/golden/capture.js` twice — expect identical `demo.json` both times (`git diff --exit-code tests/golden/demo.json` after the second run).
- [ ] **Step 3:** Rebuild the app, run `npm test`, commit: `Golden reference of the prototype's derived state`.

### Task 3: Extract the core with parity

**Files:**
- Create: `core/util.js` (`norm`, `hnorm`, `slug`, `hash`, `list`, `isoDate`, `toDate`, `addDays`, `daysUntil(s, now)`, `daysSince(s, now)`, `parseDate`, `defaultStatus`)
- Create: `core/replay.js` (`replay(events, workflows) -> State`)
- Create: `core/access.js` (`accountKey`, `itemKey`, `rotationDays`, `dueBucket`, `roleMatches`, `approverRoles`, `deriveAccess(state, imports, now) -> View`)
- Create: `core/digest.js` (`buildDigest(state, view, now, by) -> Digest`)
- Create: `tests/core/parity.test.mjs`
- Modify: `scripts/build_app.py` (`CORE_ORDER = ['util', 'replay', 'access', 'digest']`), `app/src/*.js` (delete the moved functions, call core with `new Date()`); core tests run from the repo root with `node --test tests/core/`

**Interfaces:**
- Consumes: `tests/golden/demo.json` (Task 2).
- Produces: `State` = today's `cfg` object plus `invalid: []` (filled from Task 6); `View` = today's `derive()` output. `canDecide` stays in the UI until Task 6.

- [ ] **Step 1:** Write `parity.test.mjs`: `deriveAccess(replay(g.events, []), g.imports, new Date(g.now))` reduced as in Task 2 deep-equals `g.view`; `buildDigest(...)` with `generatedAt` removed deep-equals `g.digest` minus `generatedAt`.
- [ ] **Step 2:** Run `node --test tests/core/` — FAIL (modules missing).
- [ ] **Step 3:** Move the functions; replace `today()` uses with the `now` argument.
- [ ] **Step 4:** Run `node --test tests/core/`, `python3 scripts/build_app.py`, `cd tests && npm test` — all PASS, `ERRORS: none`.
- [ ] **Step 5:** Commit: `Extract the rule core into core/ with parity tests`.

### Task 4: Workflow definitions and configuration migration

**Files:**
- Create: `workflows/access-approvals.json`, `core/workflows.js`, `tests/core/workflows.test.mjs`
- Modify: `core/replay.js`, `core/access.js`, `app/src/04-model.js` (`const BUNDLED_WORKFLOWS = [];` placeholder filled by the build), `scripts/build_app.py` (`CORE_ORDER` adds `workflows` after `util`)

**Interfaces:**
- Produces:
  - Definition shape (spec 5.3) plus for mirrored workflows `{ origin: "mirrored", kinds: ["rotation","request","access"], stages: [{ id: "decide", name: "Decide", required: 1 }], approvalMode: "tool" | "flow", sod: { noSelfDecision: true, onePersonOneStage: true, distinctApprovers: true } }`.
  - `defineWorkflow(def) -> { ok: boolean, errors: string[] }` — errors for missing `id`/`name`/`origin`, empty `stages`, `required < 1`, duplicate stage ids, unknown `origin`.
  - `State.workflows: { [id]: { current: Def, versions: [{ version, def, at, by, eventId }] } }`; bundled definitions are version 1; each valid `workflow_upsert` adds a version.
  - Role grants: `role.grants = [{ workflow: string, stage?: string, match: { [field]: string[] | "*" } }]`. Migration on replay: a role with `requestTypes`/`platforms` gets `grants: [{ workflow: "access-approvals", stage: "decide", match: { requestType, platform } }]`; `settings_set` of `requiredApprovals`/`approvalMode` becomes an override of the access-approvals definition (stage `required`, `approvalMode`).
  - `grantMatches(grant, workflowId, stageId, item) -> boolean`; `approverRoles(state, workflowId, stageId, item)` replaces the old two-argument version.
  - Each derived request item carries `defVersion` (definition version current at the latest import's `importedAt`).

- [ ] **Step 1:** Tests: `defineWorkflow` accepts `access-approvals.json` and rejects each error case above; migrated roles of the golden events produce the same approver roles per request as `g.view`; a `settings_set requiredApprovals 2` event yields `stages[0].required === 2`; a `workflow_upsert` after an import leaves that import's items on the old `defVersion`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement; parity test from Task 3 must still pass.
- [ ] **Step 4:** Run `node --test tests/core/`, rebuild, `npm test` — PASS.
- [ ] **Step 5:** Commit: `Workflow definitions; roles and settings migrate to per-workflow grants`.

### Task 5: Identity from stamps

**Files:**
- Create: `core/identity.js`, `tests/core/identity.test.mjs`, `power-automate/identity-stamp-flow.md`
- Modify: `app/src/03-stores.js` (`FolderStore` reads `stamps/*.json`; re-reads a stamp whose `lastModified` changed; `initWorkspace` creates `stamps/`; `DemoStore` reports `identity: "demo"`; `ListStore` reports `identity: "author"`)
- Modify: `core/replay.js` (`replay(events, workflows, stamps, mode)`), `docs/data-model.md` (stamps section)

**Interfaces:**
- Produces:
  - Stamp file `stamps/<eventId>.json`: `{ eventId, fileName, createdBy, modifiedBy, created, modified, versionLabel, stampedAt }`.
  - `resolveIdentity(state, event, stamp, mode) -> { status: "verified" | "pending" | "tampered" | "demo", email: string | null, personId: string | null, labelMismatch: boolean, time: string }` — `mode` is `"stamp" | "author" | "demo"`. `"author"` uses `event.account`. `time` = `stamp.created` when verified, else `event.at`. `tampered` when `modifiedBy !== createdBy` or `versionLabel !== "1.0"`. E-mails compared lower-cased and trimmed. `labelMismatch` when the person found by e-mail is not the person named in `event.by`/`payload.byId`.
  - `State.identity: { [eventId]: Identity }`.
  - `power-automate/identity-stamp-flow.md`: build steps (trigger *When a file is created or modified (properties only)*, folder `events`; *Create file* / *Update file* in `stamps/` with the JSON above, using `toLower()` on the e-mails), how to set the `stamps/` permissions (break inheritance; members Read; flow account Contribute), and the residual risk from spec 5.6.

- [ ] **Step 1:** Tests: verified with matching e-mail; `Anna.Keller@example.com ` matches `anna.keller@example.com`; no stamp → `pending`; modifiedBy differs → `tampered`; versionLabel `"2.0"` → `tampered`; label Lea + stamp Anna → `personId` Anna and `labelMismatch: true`; **out of order**: replay with the stamp present but the event added in a second replay call gives the same `State.identity` as both together; demo mode → `demo`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement `resolveIdentity`, stamp loading in `FolderStore`, and the flow document.
- [ ] **Step 4:** Run `node --test tests/core/`, rebuild, `npm test` — PASS.
- [ ] **Step 5:** Commit: `Identity from stamp files written by a Power Automate flow`.

### Task 6: Validation on replay and the decision rules

**Files:**
- Create: `core/rules.js`, `tests/core/rules.test.mjs`
- Modify: `core/replay.js`, `core/access.js` (decision counting uses only valid, verified-or-demo decisions), `app/src/05-ui.js` (drop the UI-only `canDecide`; use `canDecide` from core)

**Interfaces:**
- Consumes: `resolveIdentity` (Task 5), `approverRoles` (Task 4).
- Produces:
  - `canDecide(state, workflowId, stageId, item, personId, at) -> { ok: boolean, reason?: "no-role" | "self" | "already-decided" | "item-closed" | "no-email" }` — evaluated with roles, people and the import latest at `at`.
  - `State.validity: { [eventId]: { status: "valid" | "pending" | "invalid" | "tampered", reason?: string } }` for `decision_recorded`, `approval_requested` and every configuration event type; `State.invalid` lists the non-valid ones for Activity.
  - Replay order for rule evaluation: verified events by identity `time`, others by `at`.
  - `canDecide` applies a rule only when its switch in the item's definition is on: `sod.noSelfDecision` (reason `self`), `sod.onePersonOneStage`, `sod.distinctApprovers` (reason `already-decided`).
  - Flow results: `settings.flowAccounts: string[]` (admin-set e-mails of the account(s) the Power Automate flows run under). An `approval_completed` event counts only if its stamp's `createdBy` is in `flowAccounts`; its `responses` are then counted as the responders' decisions (matched by e-mail, checked with `canDecide`). Otherwise `invalid/not-flow-account`.

- [ ] **Step 1:** Tests: decision by a person without the role → `invalid/no-role`; by the requester → `invalid/self`; second decision by the same person → `invalid/already-decided`; four-eyes counts two distinct people only; **backdated `at`** before a role removal but stamp `created` after it → `invalid/no-role`; **import changes after the decision** so that `requestedFor` names the decider → decision stays `valid`; decision without stamp → `pending` and not counted; with `sod.noSelfDecision: false` the requester's decision is `valid`; an `approval_completed` file stamped by a person who is not in `flowAccounts` → `invalid/not-flow-account`; the same file stamped by the flow account counts the responder's approval; golden parity still holds in demo mode.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `node --test tests/core/`, rebuild, `npm test` — PASS.
- [ ] **Step 5:** Commit: `Validate decisions on replay against roles, self-decision and sign-in`.

### Task 7: Admins and configuration rights

**Files:**
- Create: `tests/core/admin.test.mjs`
- Modify: `core/rules.js` (`isAdmin(state, personId, at) -> boolean`), `core/replay.js`, `app/src/03-stores.js` (`initWorkspace` emits `workspace_initialized` with the initialising person), `app/src/06-main.js`

**Interfaces:**
- Produces:
  - Built-in role id `admin` (name "Admin"), always present, not removable.
  - `workspace_initialized` event `{ payload: { adminPersonId } }`; a log without it (existing demo/test workspaces) treats the author of the earliest `person_upsert` as admin.
  - Configuration event types (admin only): `workflow_upsert`, `role_upsert`, `role_remove`, `person_upsert`, `person_remove`, `settings_set`, `source_upsert`, `source_remove`, `alias_set`, `alias_remove`.
  - A configuration change that would leave no person holding `admin` is `invalid/last-admin`.

- [ ] **Step 1:** Tests: non-admin `role_upsert` → `invalid/not-admin` and ignored; admin's change → valid; **removing admin from the last admin** → `invalid/last-admin`; a non-admin event with an earlier `at` than the admin's but later stamp time is judged at stamp time; bootstrap from `workspace_initialized`; bootstrap fallback for a log without it.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `node --test tests/core/`, rebuild, `npm test` — PASS.
- [ ] **Step 5:** Commit: `Admin role; configuration counts only from admins`.

### Task 8: Command layer

**Files:**
- Create: `core/execute.js`, `tests/core/execute.test.mjs`
- Modify: `app/src/05-ui.js`, `app/src/06-main.js` (every write goes through `execute`; `emit` only writes the returned events)

**Interfaces:**
- Consumes: `canDecide`, `isAdmin`.
- Produces: `execute(state, actor, command, { now, newId }) -> { events: Event[] } | { error: string }`. `actor = { id, name, email, kind: "person" | "agent" | "flow" }`. Commands in this plan: `decide { itemKey, workflow, stage, decision, comment }`, `comment { itemKey, text }`, `assign { itemKey, personId }`, `send_to_flow { itemKey }`, `import { snapshot }`, and one command per configuration event type. `kind: "agent"` gets `{ error: "agents may not decide or configure" }` for `decide` and configuration. `execute` checks with the actor's *claimed* identity (the stamp is not there yet); replay remains the authority.

- [ ] **Step 1:** Tests: `decide` by an allowed person returns one `decision_recorded` event with `workflow`, `stage`, `byId`; by an agent → error; config by a non-admin → error; `assign` to an unknown person → error.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement; switch the UI handlers.
- [ ] **Step 4:** Run `node --test tests/core/`, rebuild, `npm test` — PASS.
- [ ] **Step 5:** Commit: `All writes go through one command layer`.

### Task 9: UI for verified status and workflow configuration

**Files:**
- Create: `tests/identity.test.js` (Playwright, OPFS folder; the test writes stamp files the way the flow would)
- Modify: `app/src/05-ui.js`, `app/src/01-util.js` (styles only if needed), `tests/package.json` (`test` runs `identity.test.js` too), `README.md`, `docs/data-model.md`

**Interfaces:**
- Consumes: `State.validity`, `State.identity`, `State.workflows`, `execute`.
- Produces (UI):
  - Badges on decisions and in Activity: "Awaiting confirmation", "Confirmed · <e-mail>", "Name ≠ sign-in", "Invalid: <reason>", "Changed after creation". A header line in folder mode: "Decisions count once the sign-in is confirmed (usually 5–8 minutes)."
  - Settings → **Workflows** (visible when "You are" holds `admin`): per workflow the stage list with grants (role × match fields), required approvals, separation-of-duty switches, approval mode, Save as new version; version history with a field-by-field diff; "Who could approve?" picks a current request and lists the people per stage via `approverRoles` + `canDecide`. Non-admins see the configuration read-only with "Only admins can change this."
  - Settings → People requires an e-mail for anyone holding a role. Settings → Workflows has a field "Flow accounts" (admin only).

- [ ] **Step 1:** Write `identity.test.js` with `assert`: folder workspace; Lea (approver) approves while "You are" = Lea → badge "Awaiting confirmation" and request still pending; test writes stamp with `createdBy` = Lea's e-mail → within one poll the badge is "Confirmed" and the request counts as approved; second approval with "You are" = Lea but stamp `createdBy` = Anna's e-mail → "Name ≠ sign-in" and the decision is attributed to Anna; stamp with `modifiedBy` ≠ `createdBy` → "Changed after creation"; a non-admin opening Settings → Workflows sees it read-only; an admin raises required approvals to 2 and a new version appears in the history.
- [ ] **Step 2:** Run `node tests/identity.test.js` — FAIL.
- [ ] **Step 3:** Implement the UI and update README (identity, stamp flow, setup of `stamps/` permissions) and `docs/data-model.md` (stamps, `workspace_initialized`, grants, validity).
- [ ] **Step 4:** Rebuild app and installer; run `node --test tests/core/`, `cd tests && npm test`, `python3 tests/test_build.py`, `python3 tests/test_installer.py`, `scripts/check_public_safe.sh --tree` — all PASS.
- [ ] **Step 5:** Commit: `Verified-status badges and per-workflow configuration for admins`.

---

## Done when

- `node --test tests/core/`, `cd tests && npm test`, `python3 tests/test_build.py`, `python3 tests/test_installer.py` pass; every browser test ends with `ERRORS: none`.
- In folder mode a decision counts only after its stamp, attributed to the signed-in person; configuration changes count only from admins.
- The demo still works unchanged for a first look.
- Not in this plan: native workflows, versions and stages beyond `decide`, `version`/`stage` in the Power Automate approval hand-off, the per-workflow digest section, metrics (Plan 2); MCP server (Plan 3); rename to approval-desk (Plan 4); setting up the real flow in the tenant (manual, with `power-automate/identity-stamp-flow.md`).

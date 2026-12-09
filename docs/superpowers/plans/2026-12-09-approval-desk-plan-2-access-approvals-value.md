# Approval Desk — Plan 2: Access Approvals Hardening and Value Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Access Approvals trustworthy enough and measurable enough to prove the tool's value. Only people holding an Importer role can feed requests in. Metrics show how fast and how well requests are decided, against the old e-mail process. The open items from Plans 1 and 3 are closed.

**Architecture:** Everything happens in the existing core (`core/`, replayed in the browser and by the MCP desk) and in the bundled UI (`app/src/`):
- **Importer role:** a second built-in role next to `admin`. Replay checks it per import at the import's rule time.
- **Metrics:** a new pure module `core/metrics.js` over the replayed state. It is shown in an Overview card and written into the digest.
- **Fixes:** small and local, each with its own test.

Native workflows and the press release stay parked (spec §10, decided 2026-12-09).

**Tech Stack:** plain JavaScript ES modules (core), the bundled single-file UI (`scripts/build_app.py` → `app/access-approvals.html`), `node --test` for core, Playwright for the UI, Python stdlib for build scripts.

**Spec:** [`docs/superpowers/specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md): §10 (Importer role, Access Approvals first), 5.5, 5.6, 5.7 (`import`), 5.11 (metrics, baseline), *Reminders* (digest keeps every field).

## Global Constraints

- **The digest keeps every field it has today** (5.11, *Reminders*). New data goes in new keys (`metrics`), so the existing weekday flow keeps working unchanged.
- **Storage names do not change** (5.8): `AA_Events`, `AA_Imports`, `AA_State`, `aa_me`, `workspace.json`, the folder layout. Event shape `{ id, type, at, by, actor?, payload }`. Files stay write-once.
- **Replay is the authority.** `execute` checks early with the claimed identity; `replay` decides what counts, with the sign-in from the stamp.
  - Every new rule goes into both, and its tests run in stamp mode and in demo mode.
  - Demo mode has no sign-in: every action counts (5.6), and the Importer rule does not apply.
- **Built-in roles** `admin` and `importer` cannot be created, changed or removed by events (`role_upsert`/`role_remove` refused by `execute`, invalid `built-in` in replay).
  - `importer` grants no decisions and no configuration.
  - Admin does **not** imply Importer (spec §10: "only people holding a built-in role 'Importer'").
- **Importers may still decide on imports made by others** (§10). The own-import rule (R12) stays: a decision on an item whose judged import the decider signed counts only for an admin.
- **Core stays pure** (5.1): no DOM, no I/O, no clock. Time comes in as `now`.
- **Generated files are rebuilt, never edited by hand:**
  - `python3 scripts/build_app.py` after any change in `app/src/`, `core/` or `workflows/`;
  - `python3 scripts/build_installer.py` after any change to bundled files.
  - The pre-commit hook refuses outdated builds.
- **UI:** use the existing classes (`.card`, `.kpi`, `.pill`, tables). No new colours: greys carry layout, red and bronze stay small accents.
- **Public repository:** no brand name, synthetic people only (`example.com`), no absolute paths in committed files. `scripts/check_public_safe.sh` runs in the pre-commit hook.
- **MCP (`mcp/`) must stay green:** `cd mcp && npm test`, `cd tests && node mcp-folder.test.js`. Its demo folder signs imports as the demo admin, so that person needs the Importer role (Task 1).

## Review Focus

1. **A member who is not an Importer drops an export into `imports/` by hand.**
   - Expected: the import is ignored for decisions and for the lists, and shown in the import history as *not from an Importer*. It does not block decisions on that source.
   - Task 1 test `R14: an import by a non-Importer is ignored, not blocking`.
2. **Importer granted or revoked between two imports.**
   - Expected: each import is judged by the roles at its own rule time.
   - An import made before the grant stays ignored; an import made before a revoke stays trusted.
   - Task 1 tests `R14: grant after the import does not trust it` and `R14: revoke after the import keeps it`.
3. **Requests with no counted decision yet, or rejected, in the metrics.**
   - Expected: open requests count in *open by age*, rejected ones count as decided.
   - Medians over an empty set are `null`, never `NaN`, and the card shows "—".
   - Task 3 test `metrics: empty and partial data`.
4. **A request decided through Power Automate, not in the tool.**
   - Expected: it counts as decided at the counted flow response's time, and in the share *via flow*.
   - Task 3 test `metrics: flow decisions count`.
5. **An agent comment from the MCP server.**
   - Expected: no "Name ≠ sign-in" badge when the stamp's sign-in is the person the agent acted for. A forged `actor.for` naming someone else still shows the badge.
   - Task 5 tests `agent label matches its principal` and `actor.for that is not the signer keeps the badge`.

---

### Task 1: Importer role in the core (rule R14)

**Files:**
- Modify: `core/rules.js`, `core/replay.js`, `core/execute.js`
- Modify fixtures that sign imports in stamp or author mode, so the signer holds `importer`:
  - `tests/core/imports.test.mjs`, `tests/core/execute.test.mjs`, and any other core test that fails only for that reason;
  - `tests/fake-stamps.js` and the browser tests that set up a folder workspace;
  - `mcp/demo/make-demo-folder.mjs`.
- Test: `tests/core/importer.test.mjs` (new)

**Interfaces:**
- Produces, in `core/rules.js`:
  - `IMPORTER_ROLE = 'importer'`
  - `builtInImporterRole() → { id: 'importer', name: 'Importer', description: 'May import exports from source tools', builtIn: true, grants: [] }`
  - `isImporter(c, email, at) → boolean`: true when a person with that e-mail (lower-cased) holds `importer` in `c` as passed. The caller passes the state as of `at`.
- Replay:
  - `c.roles.importer` is always present.
  - `c.importTrust[importId]` may now be `{ status: 'invalid', reason: 'not-importer', email, time }`.
- Execute: `import` returns `{ error: 'only Importers may import' }` unless the actor's person holds `importer`. The exceptions are demo mode (`c.admin.via === 'demo'`) and `opts.setup`. An `import` carrying `source` additionally needs admin, as today.

**Rule R14 (replay).**
- In stamp and author mode, an import whose sign-in is verified counts as trusted only if, at its rule time, the signer's e-mail belongs to a person holding `importer`. The rule time is the stamp's `created`, or `importedAt` in author mode.
- An import that fails this check is not trusted and does **not** block its source (unlike conflict or tampered imports). It is also left out of `c.imports`, so the lists show only data an Importer brought in. It stays listed for the history: `c.ignoredImports`, an array of the import objects.
- Because people and roles change during the single replay pass, imports are evaluated inside that pass:

```
Each verified import becomes a pass entry at its rule time, ordered before events with the same time.
When the pass reaches it: isImporter(c, email, t) ? addTrusted(i, s) : mark importTrust not-importer.
Decisions later in the pass only see imports already added (itemAt already filters t <= at).
```

  Pending, conflict, tampered and bad-id imports keep today's handling.

- [ ] **Step 1: Write the failing tests** in `tests/core/importer.test.mjs`, in stamp mode, with Anna as bootstrap admin, as in `execute.test.mjs`:
  - `R14: an import by an Importer is trusted`: Marc holds `['r-lead', 'importer']` and imports; Paul (r-lead) decides; the decision is valid.
  - `R14: an import by a non-Importer is ignored, not blocking`: an earlier import by Marc (Importer), then a later import by Lea (no `importer`), then a decision by Paul after both.
    - The decision is valid and judged against Marc's import.
    - `importTrust[lea's id]` equals `{ status:'invalid', reason:'not-importer', … }`.
    - `c.imports` does not contain Lea's import; `c.ignoredImports` does.
  - `R14: grant after the import does not trust it`: Lea imports at T(9) and gets `importer` at T(10). The decision at T(11) has reason `untrusted-item` (no trusted import).
  - `R14: revoke after the import keeps it`: Marc imports at T(9) and loses `importer` at T(10). The decision at T(11) is valid.
  - `R14: demo mode ignores the rule`: the same data in mode `'demo'` gives a valid decision.
  - `R14: importer is built-in`: `role_upsert {id:'importer'}` → `execute` error `the importer role is built-in`; in replay, invalid with reason `built-in`.
  - `execute: only Importers may import`: Lea (no role) gets `{ error: 'only Importers may import' }`; Marc gets the import; in demo mode Lea gets it too.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement R14** in `rules.js`, `replay.js` and `execute.js`. Extend the existing built-in checks for `admin` in replay and execute to cover `importer` too.
- [ ] **Step 4: Update the fixtures** so the existing suites pass again. Every person who signs an import in stamp or author mode gets `importer`.
  - In `mcp/demo/make-demo-folder.mjs`, add a `person_upsert` for Sara Rossi that adds `importer` to her roles. It is signed by Sara and timed before the first import.
  - Do not change any assertion's expected values. If an expected value would have to change, stop and report it.
- [ ] **Step 5: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`, `cd tests && node mcp-folder.test.js`. Expected: all pass.
- [ ] **Step 6: Commit** with the message "Importer role (R14): only Importers' imports are trusted, judged at the import's time".

### Task 2: Importer role in the UI and docs

**Files:**
- Modify: `app/src/05-ui.js` (Import tab, import history, role list), `app/src/04-model.js` if a helper is needed
- Modify docs: `docs/data-model.md`, `README.md`, `power-automate/identity-stamp-flow.md` (setup order), spec §10 ("Implemented in Plan 2" becomes "Implemented in Plan 2 as rule R14"), spec 5.7 table (`import`: person with role Importer)
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js` or `tests/identity.test.js` (folder-mode cases), whichever already sets up a stamped folder workspace

**Interfaces:**
- Consumes: `IMPORTER_ROLE`, `isImporter` and `c.ignoredImports` (Task 1); `importTrust[id].reason === 'not-importer'`.
- Produces this UI behaviour:
  - **Import tab, outside demo mode, when "You are" does not hold `importer`:** the drop zone is replaced by the text "Only people with the Importer role can import. Ask an admin to grant it in Settings › People." The file input is absent.
  - **Import history:** lists `cfg.imports` plus `cfg.ignoredImports`, newest first, with a status pill per import:
    - `Confirmed` (verified or demo);
    - `Awaiting confirmation` (pending);
    - `Not from an Importer · ignored` (not-importer);
    - `Not trusted` (conflict, tampered, bad-id);
    - the file name shown as now.
  - **Settings › Roles** shows *Importer* as built-in, read-only, like *Admin*, with its description.
  - **After setting up a new folder,** the toast reads "Add your team first — give yourself Admin and Importer, then choose who you are at the top right".

- [ ] **Step 1: Write the failing UI tests** in a stamped folder workspace (`tests/fake-stamps.js`):
  - `import tab is closed to non-Importers`: "You are" = a person without `importer`, so `#drop` is absent and the text above is visible; for an Importer, `#drop` is present.
  - `history marks an import by a non-Importer`: write an import file signed by a non-Importer and stamp it. The history row shows `Not from an Importer · ignored`, and the Requests tab does not show that import's records.
  - `importer role is read-only`: the role row for Importer has no edit button.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node <file>`. Expected: FAIL.
- [ ] **Step 3: Implement**, then rebuild the app and the installer.
- [ ] **Step 4: Update the docs.**
  - data-model: built-in roles, `importTrust` reasons including `not-importer`, `ignoredImports`.
  - identity-stamp-flow setup order: after `_bootstrap.json`, the first admin creates their person with Admin and Importer.
  - spec §10 and 5.7 as listed under Files.
- [ ] **Step 5: Run** `cd tests && npm test && npm run test:core`, `python3 tests/test_installer.py` (the Python tests run as scripts), `scripts/check_public_safe.sh --tree`. Expected: all pass.
- [ ] **Step 6: Commit** with the message "Importer role in the UI: import closed to non-Importers, history shows trust".

### Task 3: Metrics in the core and the digest

**Files:**
- Create: `core/metrics.js`
- Modify:
  - `core/replay.js`: record rule time on counted decisions; record who acted per item.
  - `core/digest.js`: a `metrics` key.
  - `core/util.js`: `DEFAULT_SETTINGS.baselineDaysToDecision = null`.
  - `scripts/build_app.py`: add `metrics.js` to `CORE_ORDER` before `digest.js`.
- Test: `tests/core/metrics.test.mjs` (new)

**Interfaces:**
- Replay additions:
  - every entry pushed by `count(key, …)` gains `at` (the rule time `t`, ISO);
  - `c.touch[key]`: an array of `{ personId, at }`, appended for every **counted or valid** `decision_recorded`, `note_added`, `item_assigned` and `approval_requested` event, and for each counted flow response;
  - `personId` is the verified signer's person id. In demo mode it is the named person's id, falling back to the label.
- Produces `metrics(c, view, now: Date, { days = 90, months = 6 } = {}) → Metrics` in `core/metrics.js`:

```
Metrics = {
  workflow: 'access-approvals',
  period: { from: ISO date, to: ISO date, days },                    // last `days` days up to now
  decided:  { total, approved, rejected, viaFlow, viaTool },         // requests closed in the period
  daysToDecision: { median, p90, baseline },                         // days from requestedAt to close; null when no data
  openByAge: { '0-2': n, '3-7': n, '8-14': n, '15+': n },            // pending requests now, by age in days
  peopleInvolved: { median },                                        // distinct personIds in touch[key] per decided request
  rotations: { total, overdue, onTimeShare },                        // onTimeShare = 1 - overdue/total, null if total 0
  months: [{ month: 'YYYY-MM', decided, medianDaysToDecision }]      // last `months` calendar months, oldest first
}
```

  **Closed** means the counted decision that made the tally reach `need`, or the first counted rejection. Its `at` is the close time. Days to decision = whole days from `requestedAt` (a date) to the close time's date; when `requestedAt` is missing, the request is left out of `daysToDecision` but still counted in `decided`. Median and p90 use the nearest-rank method over sorted values. `baseline` = `c.settings.baselineDaysToDecision` (a number or null).
- Produces: `buildDigest(c, v, now, by)` returns everything it returns today plus `metrics: metrics(c, v, now)`.

- [ ] **Step 1: Write the failing tests** in `tests/core/metrics.test.mjs`. Use a `world()` helper like `execute.test.mjs`, in stamp mode with Importer fixtures. Fixed `now` = `2026-03-31T12:00:00.000Z`.
  - `metrics: time to decision`: three requests with `requestedAt` 2026-03-01, 03-02 and 03-05, approved (need 1) by a counted decision at 03-03, 03-06 and 03-06. `daysToDecision.median === 2` and `p90 === 4`; `decided.total === 3`, `approved === 3`, `viaTool === 3`.
  - `metrics: flow decisions count`: one request closed by a counted `approval_completed` response gives `decided.viaFlow === 1`, with the close time equal to the response's rule time.
  - `metrics: rejected counts as decided`: one rejection gives `decided.rejected === 1`.
  - `metrics: empty and partial data`: no requests gives `daysToDecision.median === null`, `p90 === null`, `openByAge` all zero, `rotations.onTimeShare === null`, and no value anywhere in the result is `NaN`. A pending request aged 10 days falls into `'8-14'`.
  - `metrics: people involved`: a request with a note by Anna, an assignment by Marc and a decision by Paul has `peopleInvolved.median === 3`.
  - `metrics: months`: decisions in January and March 2026 with `months: 3` give `[{month:'2026-01',…},{month:'2026-02',decided:0,medianDaysToDecision:null},{month:'2026-03',…}]`.
  - `metrics: baseline`: `settings_set {key:'baselineDaysToDecision', value:5}` gives `daysToDecision.baseline === 5`.
  - `digest keeps its fields`: `Object.keys(buildDigest(...))` contains every key it had before, plus `metrics`.
  - The golden parity test (`tests/core/parity.test.mjs`) still passes. If it compares the digest, extend its reduced shape only by `metrics`, documented in `tests/golden/reduce.js`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the replay additions, `metrics.js` and the digest key. Then run `python3 scripts/build_app.py` so the app bundles `metrics.js`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message "Metrics for Access Approvals (spec 5.11): time to decision, open by age, flow share, baseline; in the digest".

### Task 4: Metrics in the UI

**Files:**
- Modify: `app/src/05-ui.js` (`vOverview`, `vGeneral`), `app/src/04-model.js` (if a `metricsNow()` helper keeps the view tidy)
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js`

**Interfaces:**
- Consumes `metrics(cfg, view, new Date())` (Task 3).
- Produces:
  - **Overview, a card "How approvals perform" with the sub-title "last 90 days",** placed below the two existing cards. It contains:
    - a KPI row: *Decided* (`decided.total`, sub "x approved · y rejected"); *Median days to decision* (`median` or "—", sub "e-mail process: N days" when `baseline` is set, else "set a baseline in Settings"); *Decided via Power Automate* (share in %, or "—"); *Open requests* (the sum of `openByAge`, sub "15+ days: n");
    - a table *By month* (Month · Decided · Median days);
    - a line *Open by age* `0–2 d: n · 3–7 d: n · 8–14 d: n · 15+ d: n`;
    - *Rotations on time*: `onTimeShare` as a %, or "—".
  - **Settings › General:** a number field "Days to decision in the e-mail process (baseline)", saved as `settings_set baselineDaysToDecision`. It accepts an empty value (null) or a number ≥ 0 and is admin-only like the other settings.

- [ ] **Step 1: Write the failing UI tests** in demo mode:
  - `overview shows the performance card`: the card title is present, the *Decided* KPI shows a number, and the month table has 6 rows.
  - `baseline appears after it is set`: set it to 5 in Settings › General as an admin (demo mode: everything editable), and the Overview shows "e-mail process: 5 days".
  - `empty workspace shows dashes, not NaN`: a fresh demo-less folder has no "NaN" in the page text.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node app.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, then rebuild the app and the installer.
- [ ] **Step 4: Run** `cd tests && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Overview: how approvals perform, with the e-mail baseline".

### Task 5: Core fixes from Plans 1 and 3

**Files:**
- Modify: `core/access.js`, `core/identity.js`, `core/execute.js`, `core/replay.js`
- Modify Plan 3 artefacts that pin the old behaviour:
  - `tests/mcp-folder.test.js`: it now asserts the badge is **absent** on the agent row;
  - `mcp/README.md`: remove the "Name ≠ sign-in is expected" note from the demo script and Limits.
- Test: `tests/core/fixes.test.mjs` (new)

**Interfaces and the fix for each:**
- **F1 `deriveAccess`.** The workflow id comes from the item's source. `core/access.js` lines with `'access-approvals'` in `approverRoles(...)` and `stageTally(...)` use `src.workflow || 'access-approvals'` and set `it.workflowId` on every item.
- **F2 `namedPerson`** (`core/identity.js`). When `event.actor && event.actor.kind === 'agent' && event.actor.for` names an existing person, that person is the named person. So `labelMismatch` is false exactly when the stamp's signer is that person. `actor` affects only this display label, never counting.
- **F3 `execute` decide.** The workflow is the item's (`it.workflowId`). A `cmd.workflow` that differs returns `{ error: 'this item belongs to another workflow' }`.
- **F4 `execute` send_to_flow.** It refuses when `it.local.state` is `approved` or `rejected`, with `{ error: 'this request is already decided' }`.
- **F5 replay, malformed stamp body.** A stamp whose `event`/`import` key is present but not a usable body (wrong id, not an object, an array) makes the event or import invalid with reason `bad-stamp`. It never falls back silently to the body-less rules.

- [ ] **Step 1: Write the failing tests** in `tests/core/fixes.test.mjs`:
  - `F1: a second mirrored workflow`: a bundled copy of the Access Approvals definition with id `aa-copy` and a source with `workflow: 'aa-copy'`. A role granting only `aa-copy` is listed in `it.roles` for that source's item, and not for an `access-approvals` source's item. `it.workflowId === 'aa-copy'`.
  - `agent label matches its principal` (F2): an event with `by: 'Drafting agent (for Lea Brunner)'`, `actor: {kind:'agent', for:'p-lea'}`, stamped as Lea, has `labelMismatch === false`.
  - `actor.for that is not the signer keeps the badge` (F2): the same event stamped as Marc has `labelMismatch === true`.
  - `F3`: decide with `workflow: 'other'` on an Access Approvals item returns that error.
  - `F4`: send_to_flow on an approved item returns that error.
  - `F5`: a stamp with `event: []` gives validity `{ status:'invalid', reason:'bad-stamp' }`; a stamp with `event: { id: 'other' }` gives the same.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** F1–F5, update the Plan 3 test and README lines, and run `python3 scripts/build_app.py`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test && node mcp-folder.test.js`, `cd mcp && npm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message "Core fixes: workflow id from the source, agent label, decide/send guards, malformed stamp bodies".

### Task 6: UI fixes and remaining docs

**Files:**
- Modify: `app/src/05-ui.js`
- Modify docs:
  - spec 5.6: the *Core rule* bullet "changed after creation …" and "The display still uses all imports" reworded to the R13 body rule and R14;
  - spec 5.5: "UI hides configuration screens" becomes "shows them read-only";
  - `power-automate/identity-stamp-flow.md`: trigger *Concurrency control* on, degree 1, with the reason ("a copy and its original must never be stamped in parallel");
  - `docs/superpowers/plans/README.md`: Plan 2 status.
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js`, `tests/identity.test.js`

**The fixes:**
- **U1** The *Send to approvers* button shows only when the item's pinned approval mode is `flow` (not the global setting), the item is pending, and `local.state` is neither `approved` nor `rejected`.
- **U2** `whoCould` uses `checkDecide` (so flow mode, sent-to-flow and closed items show the right reason), not `canDecide`.
- **U3** Role editor: an empty *request types* or *platforms* field refuses to save with the toast "Enter * for all, or at least one value". New grants are written without `missing`.
- **U4** Requests table and drawer: an item with an uncounted decision whose status is `pending` shows the pill `Awaiting confirmation`.

- [ ] **Step 1: Write the failing UI tests:**
  - `U1`: in demo mode, an approved request has no *Send to approvers* button even when the global approval mode is `flow`.
  - `U2`: in the drawer of a request sent to the flow, *who could approve* shows the sent-to-flow reason.
  - `U3`: saving a role with an empty platforms field shows the toast and writes no event.
  - `U4`: in a stamped folder, a fresh decision without its stamp shows `Awaiting confirmation` in the Requests table.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node app.test.js && node identity.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, rebuild the app and the installer, and update the docs listed under Files.
- [ ] **Step 4: Run** everything: `cd tests && npm run test:core && npm test`, `cd mcp && npm test`, `cd tests && node mcp-folder.test.js`, each `python3 tests/test_*.py`, `scripts/check_public_safe.sh --tree`. Expected: all pass.
- [ ] **Step 5: Commit** with the message "UI fixes (send button, who could, empty grants, awaiting pill); spec and flow guide updated".

---

## Not in this plan

- **Native workflows, the press release, MCP `submit`/`add_version`/`add_flag`/`remind`:** parked (spec §10).
- **Versioning role grants** (spec §10, open).
- **The lists adapter's empty-Title case:** lists mode is unused.
- **MCP `metrics` tool:** a one-row addition to `mcp/tools.mjs` once this plan is merged. It can go with the next MCP change.

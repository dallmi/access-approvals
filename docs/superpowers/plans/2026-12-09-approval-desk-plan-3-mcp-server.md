# Approval Desk — Plan 3: MCP Server (Demo Shell) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local MCP server (Node, stdio) through which an AI agent reads and works on the same Access Approvals folder that the browser UI has open in folder mode. The agent works only through the core command layer and never decides. It comes with a demo folder and a scripted demo, and is built so that later workflows plug in through registrations instead of code changes.

**Architecture:** A new `mcp/` package holds a Node file-system store with the same folder layout and file naming as the browser `FolderStore`. A "desk" module replays that folder with the unchanged core (`replay`, `deriveAccess`, `execute`, `checkDecide`) and returns stable JSON shapes. The MCP server is generated from a **tool table** (data: name, input schema, handler); item shapes come from a **workflow view registry** keyed by workflow id. A later workflow or command adds one registry entry and its core command, and leaves the server, store and existing tools untouched. For the local demo there is no Power Automate, so a demo-only stamper stands in for the identity stamp flow. Everything then runs under the real stamp-mode rules, just as in the tenant.

**Tech Stack:** Node ≥ 22 (ES modules), `@modelcontextprotocol/sdk` (official MCP SDK; `McpServer`, `StdioServerTransport`, and `Client` + `StdioClientTransport` in tests), `zod` for tool input schemas, `node --test`, and the existing Playwright suite for one browser cross-check.

**Spec:** [`docs/superpowers/specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md): 5.10 MCP server, 5.7 commands and actor, 5.6 identity, 5.9 storage interface, delivery step 5.

**Scope (decided 2026-12-09, spec §10).** Access Approvals only. Native workflows and the press release are parked until the tool has proven its value, so this plan builds no native commands, no press-release data and nothing that depends on Plan 2. It needs only Plan 1, which is merged. What it does build for later is the two seams named above, each covered by a test that extends the server without changing it. The section *Extension points* at the end says what a later workflow adds.

## Global Constraints

- **Core is read-only for this plan.** Do not change `core/`, `app/` or `workflows/`; Plan 2 owns them (the `deriveAccess` workflow-id fix is Plan 2's). The server calls `execute()` for every write and never builds a command event itself. The one exception is the shell-level `actor` field added to events, described below.
- **Agents.** Agents may submit, comment, flag, query and remind; only people decide (spec 4, anti-goals). `decide` is refused for `kind: "agent"` (5.7). Assign, send_to_flow, import and configuration are not exposed as tools; `execute` refuses them for agents anyway.
- **Actor.** The actor is "a configured agent identity acting for a named person" (5.7):
  - shape: `{ id: <person id>, name: "<agent name> (for <person name>)", email: <person email>, kind: "agent" }`;
  - every event the server writes also gets `actor: { kind: "agent", name: <agent name>, for: <person id> }` (the event shape `{ id, type, at, by, actor?, payload }` from 5.8).
- **Folder layout and naming** must equal the browser `FolderStore` (`app/src/03-stores.js`):
  - folders: `events/`, `imports/<sourceId>/`, `stamps/`, `state/`, `workspace.json`;
  - event and import files: `` `${iso.replace(/[:.]/g,'-')}_${slug(by)}_${id}.json` ``, checked with `NAME_RE = /^\d{4}-\d{2}-\d{2}T[\d-]+Z_[a-z0-9-]+_[a-z0-9]+\.json$/`;
  - ids match `^[a-z0-9]+$`; use 8 characters from `crypto.randomBytes`;
  - `_file` is set on read and never written.
- **Identity mode.** The server always replays in mode `"stamp"`, like the browser folder mode. It never writes into `stamps/`. Only `mcp/demo/stamper.mjs` does that, and only in a folder whose `workspace.json` has `"demo": true`.
- **Public repo.** No brand name. Synthetic people only, with `example.com` addresses. No absolute paths in committed files. `scripts/check_public_safe.sh` runs in the pre-commit hook.
- **Not in the installer** (5.10). `scripts/build_installer.py` `EXCLUDE` gets `mcp`.
- **stdout is the protocol.** The server logs only to stderr.
- **Extensibility without shell changes.** `server.mjs` contains no tool names and no workflow ids; it registers whatever `tools.mjs` exports. `desk.mjs` contains no workflow-specific projection; it looks the workflow up in `views.mjs`. No `if (workflow === 'access-approvals')` outside `views.mjs`. Do not build anything for native workflows beyond these seams (YAGNI).
- Dependencies live only in `mcp/package.json`, and `mcp/package-lock.json` is committed. `node_modules/` is already ignored at any depth.

## Review Focus

1. **The UI and the agent write to one folder at the same time.** Every tool call re-reads the folder; there is no cross-call cache, so a file the browser wrote a second ago is seen (Task 3 test `sees files written by another writer`).
2. **A half-synced or foreign file in `events/`.** Invalid JSON or a name that fails `NAME_RE` is skipped and counted in `info().unexpected`, never thrown (Task 1 test `skips unreadable and foreign files`).
3. **A wrong agent configuration.** If `DESK_ACT_FOR` is unknown or that person has no e-mail, the server still starts. Every tool returns `isError` with the text `agent acts for an unknown person` or `the person the agent acts for has no e-mail address` (Task 4 test).
4. **Bad tool input** (unknown item key, empty comment, decision outside approved/rejected). The tool returns `isError` with the `execute` message and writes no file, instead of a protocol-level exception (Task 4 tests count files before and after).
5. **The agent tries to approve.** `decide` returns `isError` with `agents may not decide or configure` and writes nothing, even when the principal holds the deciding role (Task 4 test `decide is refused for the agent`).

---

### Task 1: Node folder store and the `mcp/` package

**Files:**
- Create: `mcp/package.json`, `mcp/folder-store.mjs`, `mcp/ids.mjs`
- Modify: `scripts/build_installer.py` (add `mcp` to `EXCLUDE`)
- Test: `mcp/test/folder-store.test.mjs`

**Interfaces:**
- Produces:
  - `newId(): string`, 8 characters of `[a-z0-9]` (`mcp/ids.mjs`).
  - `class NodeFolderStore` (`mcp/folder-store.mjs`), the spec 5.9 interface over `node:fs/promises`:
    - `constructor(root: string)`
    - `readAll(): Promise<{ events, imports, stamps }>`. It reads all files fresh on every call. `stamps` is keyed exactly like the browser `readStamps`: `<eventId>`, `import-<importId>`, `_bootstrap`. A stamp whose `eventId` does not match its file name is skipped and counted.
    - `writeEvent(e): Promise<string>` returns the file name.
    - `writeImport(i): Promise<string>`
    - `info(): { kind: 'folder', shared: true, identity: 'stamp', unexpected: number }`
- `mcp/package.json`:
  - `"type": "module"`, `"engines": { "node": ">=22" }`;
  - dependencies `@modelcontextprotocol/sdk` and `zod`, at the current versions from `npm install`;
  - scripts `"test": "TZ=UTC node --test test/*.test.mjs"` and `"start": "node server.mjs"`.

- [ ] **Step 1: Write the failing tests** in a temp dir (`fs.mkdtemp`):
  - `writes events with browser naming`: `writeEvent({ id:'ab12cd34', at:'2026-12-09T10:00:00.000Z', by:'Lea Brunner', type:'note_added', payload:{} })` creates `events/<name>`. The name matches `NAME_RE` and ends with `_lea-brunner_ab12cd34.json`, and the file content has no `_file`.
  - `reads back with _file`: `readAll().events[0]._file` equals the written name.
  - `imports go under their source`: `writeImport({ id:'im1', sourceId:'portal', importedBy:'Sara Rossi', importedAt:..., records:[] })` creates `imports/portal/…_sara-rossi_im1.json`.
  - `stamps keyed like the browser`: `stamps/ab12cd34.json` with `eventId:'ab12cd34'` → key `ab12cd34`; `stamps/import-im1.json` with `eventId:'im1'` → key `import-im1`; `_bootstrap.json` → `_bootstrap`; `stamps/zz.json` with `eventId:'other'` → skipped, `unexpected` = 1.
  - `skips unreadable and foreign files`: `events/notes.txt` and a correctly named file containing `{"id":` → both skipped, no throw. `unexpected` counts the foreign name; the broken JSON is skipped silently, because the browser retries it.
  - `missing folders read as empty`: an empty root returns `{ events: [], imports: [], stamps: {} }`.
  - `newId`: 1000 ids all match `^[a-z0-9]{8}$` and are unique.
- [ ] **Step 2: Run** `cd mcp && npm install && npm test`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `ids.mjs` and `folder-store.mjs`. Import `slug` from `../core/util.js` so the slug equals the browser's. Use the same `NAME_RE`. `writeEvent`/`writeImport` create missing folders.
- [ ] **Step 4: Add `mcp` to `EXCLUDE`** in `scripts/build_installer.py`, then rebuild the installer as the README describes. Run `python3 -m pytest tests/test_installer.py -q`. Expected: PASS.
- [ ] **Step 5: Run** `npm test` in `mcp/`. Expected: all pass.
- [ ] **Step 6: Commit** `mcp/ scripts/build_installer.py install_access_approvals.py` with the message "MCP: Node folder store with the browser's layout and naming".

### Task 2: Demo stamper and demo folder

**Files:**
- Create: `mcp/demo/stamper.mjs`, `mcp/demo/make-demo-folder.mjs`
- Test: `mcp/test/demo.test.mjs`

**Interfaces:**
- Consumes: `NodeFolderStore` (Task 1); `replay` from `core/replay.js`; `tests/golden/demo.json` (the browser demo data, 6 people, 4 imports).
- Produces:
  - `stampFolder(root: string): Promise<number>` (`mcp/demo/stamper.mjs`). This is one pass and returns the number of stamps written.
    - It refuses (throws `not a demo folder`) unless `workspace.json` has `demo: true`.
    - For every event or import file without a stamp, it writes `stamps/<id>.json` (imports: `stamps/import-<id>.json`) with these fields:
      - `{ eventId, fileName, itemId: 'item-'+id, createdBy, modifiedBy: createdBy, created, modified: created, versionLabel: '1.0', stampedAt: created }`;
      - plus `event` or `import`: the parsed file without `_file`;
      - `created` is the event's `at` or the import's `importedAt`, the same as `tests/fake-stamps.js`.
  - CLI: `node mcp/demo/stamper.mjs <folder> [--watch]`. With `--watch` it runs a pass every 1 s until Ctrl-C. This stands in for the stamp flow's 5–8 minutes.
  - `makeDemoFolder(target: string): Promise<void>` and CLI `node mcp/demo/make-demo-folder.mjs <target>`. It refuses a non-empty target and writes:
    - `workspace.json` `{ app: 'access-approvals', version: 1, createdAt, demo: true, demoAdmin: 'sara.rossi@example.com', flowAccount: 'flow@example.com' }`;
    - `stamps/_bootstrap.json` `{ admins: [{ email: 'sara.rossi@example.com' }] }`;
    - the events and imports of `tests/golden/demo.json`, through `NodeFolderStore`;
    - one `settings_set` event `{ key: 'flowAccounts', value: ['flow@example.com'] }` by Sara Rossi, timed before the first flow event;
    - stamps for everything.

**Signer rule** (who `createdBy` is). It is demo-only and documented as such in the file header: in the tenant, the flow takes the real sign-in.

| Order | Condition | Signer |
|---|---|---|
| 1 | `event.actor.kind === 'agent'` | e-mail of person `actor.for` (in the tenant, the principal's machine uploads it) |
| 2 | `approval_completed` | `workspace.flowAccount` |
| 3 | `payload.byId` | that person's e-mail |
| 4 | a person whose name equals `event.by` | that person's e-mail |
| 5 | everything else (`setup`, imports) | `workspace.demoAdmin` |

People are taken from the `person_upsert` events in the folder, the latest per id.

- [ ] **Step 1: Write the failing tests:**
  - `refuses a real folder`: without `demo: true`, `stampFolder` rejects with `not a demo folder`, and `stamps/` stays absent.
  - `demo folder replays clean in stamp mode`: `makeDemoFolder(tmp)`, then `NodeFolderStore.readAll()`, then `replay(events, bundled, stamps, 'stamp', imports)`. Expect `cfg.invalid` to equal `[]`, and every event's `cfg.validity[id].status` to be `'valid'`.
  - `same decisions as the browser demo`: for every key, the decision count of `cfg.decisions` equals the count from replaying `demo.json` in mode `'demo'`. The same holds for `cfg.notes` and `cfg.flow`.
  - `agent events are signed by the principal`: write a `note_added` with `actor: { kind:'agent', name:'Drafting agent', for:'p-lea' }`, run `stampFolder`, and the stamp's `createdBy` is `lea.brunner@example.com`.
  - `idempotent`: a second `stampFolder` returns 0.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement both files.** If `cfg.invalid` is not empty, fix the signer rules or the demo events added in this task, never `core/`. Record the reason as a ruling in the ledger.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "MCP demo: stamp stand-in and demo folder for the stamp-mode rules".

### Task 3: Desk: state, workflow views and the command runner

**Files:**
- Create: `mcp/desk.mjs`, `mcp/views.mjs`
- Test: `mcp/test/desk.test.mjs`

**Interfaces:**
- Consumes:
  - `NodeFolderStore`, `newId` (Task 1);
  - `replay`, `deriveAccess`, `execute`, `checkDecide`, `peopleWithRoles` from `core/`;
  - `makeDemoFolder`, `stampFolder` (Task 2), in tests.
- Produces the **workflow view registry** in `mcp/views.mjs`:
  - `VIEWS: { [workflowId]: View }`, with one entry now: `'access-approvals'`.
  - `View = { items(state) → item[], summary(item, state) → ItemSummary, detail(item, state) → ItemDetail, canDecide(item, state, personId, now) → bool }`. For Access Approvals: `items` = `view.requests ∪ view.rotations ∪ view.access`; `canDecide` = `checkDecide(cfg, it, personId, 'access-approvals', 'decide', now).ok` for requests, `false` otherwise.
  - `viewFor(workflowId) → View | null`. Items whose workflow has no view are left out of the lists and `get_item` answers `no view for workflow <id>`. A workflow present in `cfg.workflows` without a view is still listed by `list_workflows`, with `viewable: false`.
- Produces `openDesk({ root, workflowsDir, agentName, actFor, clock?, views = VIEWS }) → desk` (the desk only talks to views, never to Access Approvals fields):
  - `desk.load(): Promise<{ cfg, view }>`. It reads fresh, then runs `replay(..., 'stamp', imports)` and `deriveAccess(cfg, cfg.imports, now)`.
  - `desk.actor(cfg) → actor | { error }`. The errors are `agent acts for an unknown person` and `the person the agent acts for has no e-mail address`.
  - `desk.run(command) → Promise<{ written: string[] } | { error }>`. It loads, builds the actor, calls `execute` with `{ now: clock(), newId }`, adds `actor` to each event, writes the events and returns the file names. It never writes on error.
  - `desk.listWorkflows(cfg) → [{ id, name, origin, version, viewable, stages: [{ id, name, required }] }]`
  - `desk.listItems(state, { workflow?, kind?, state?, assignedTo?, overdue?, limit = 50 }) → { total, items: ItemSummary[] }`
    - `overdue` means requests with `age > settings.oldRequestDays`, or rotation/access items with bucket `overdue`/`expired`.
  - `desk.getItem(state, key) → ItemDetail | { error: 'unknown item' }`
  - `desk.myQueue(state) → ItemSummary[]`: items of every registered view where `view.canDecide(it, state, actFor, now)`. These are the principal's items; the agent can point to them but not decide them.
  - **ItemSummary** (common to every view: `key, workflow, kind, state, assignedTo, ageDays`; the rest is the Access Approvals view's): `{ key, workflow, kind, account, platform, requestType?, requestedFor?, requestedBy?, requestedAt?, sourceStatus: status, state: local?.state ?? null, approvals: local ? counted + '/' + need : null, assignedTo: assigned?.name ?? null, ageDays: age ?? null, source: sourceName }`
  - **ItemDetail:** ItemSummary plus:
    - `notes: [{ at, by, text }]`
    - `decisions: [{ at, by, decision, comment }]` (counted only)
    - `uncounted: [{ by, status, reason }]`
    - `flow: { requested: bool, completed: bool }`
    - `couldDecide: [person names]` (`peopleWithRoles(cfg, it.roles)`)

- [ ] **Step 1: Write the failing tests** against a fresh demo folder (`clock` fixed at `'2026-12-09T09:00:00.000Z'`, `actFor: 'p-lea'`, `agentName: 'Drafting agent'`):
  - `lists the demo requests`: `listItems(s, { kind: 'request' }).total` equals the number of requests in `demo.json.view`, or in a demo-mode `deriveAccess` of `demo.json`.
  - `comment is written as the agent`: run `{ type: 'comment', itemKey: <a request key>, text: 'Checked the account owner.' }`. One file is written; its event has `type: 'note_added'`, `by: 'Drafting agent (for Lea Brunner)'` and `actor: { kind: 'agent', name: 'Drafting agent', for: 'p-lea' }`. After `stampFolder`, `getItem` lists the note.
  - `decide is refused`: `run({ type: 'decide', itemKey, decision: 'approved' })` returns `{ error: 'agents may not decide or configure' }` and `events/` keeps its file count.
  - `sees files written by another writer`: write a `note_added` event straight into `events/`, as the browser does, stamp it, and the next `getItem` shows it without a new desk.
  - `unknown principal`: with `actFor: 'p-nobody'`, `run(comment)` returns `{ error: 'agent acts for an unknown person' }`.
  - `limit`: `listItems(s, { limit: 2 }).items.length === 2`, and `total` stays the full count.
  - `a second workflow plugs in by registration`: pass `views: { ...VIEWS, 'test-flow': fakeView }` where `fakeView.items` returns one item `{ key: 'tf:1', workflowId: 'test-flow' }`; `listItems(s, { workflow: 'test-flow' })` returns it and `getItem(s, 'tf:1')` uses `fakeView.detail`. No other file changes.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `desk.mjs`. Read the bundled workflows from `workflowsDir/*.json`. The default is `../workflows` relative to the module (`new URL(..., import.meta.url)`).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "MCP: desk — fresh replay per call, stable item shapes, writes only through execute".

### Task 4: MCP server and the tool table

**Files:**
- Create: `mcp/server.mjs`, `mcp/tools.mjs`
- Test: `mcp/test/server.test.mjs`

**Interfaces:**
- Consumes: `openDesk` (Task 3).
- Configuration comes from the environment:
  - `DESK_FOLDER` is required; the server exits with code 2 and a stderr message without it;
  - `DESK_ACT_FOR` is the person id;
  - `DESK_AGENT_NAME` defaults to `Agent`.
- Produces the **tool table** `TOOLS` in `mcp/tools.mjs`: an array of `{ name, description, input: <zod shape>, handler(desk, args) → Promise<json | { error }> }`. Command tools are one-liners over `desk.run({ type, ...args })`; agent rights come only from core `execute`, never from the table.
- Produces `createServer({ desk, tools = TOOLS }) → McpServer` and the stdio entry in `server.mjs`. `createServer` registers each row, wraps the result as text JSON and turns `{ error }` into `isError`.
- The MCP server is named `approval-desk` and has these tools. Each returns a single `text` content holding JSON. Errors come back as `{ isError: true, content: [{ type: 'text', text: <message> }] }` and never throw.

| Tool | Input (zod) | Calls |
|---|---|---|
| `list_workflows` | — | `listWorkflows` |
| `list_items` | `workflow?`, `kind?` (`rotation`/`request`/`access`), `state?`, `assignedTo?`, `overdue?` bool, `limit?` int 1–200 | `listItems` |
| `get_item` | `itemKey` | `getItem` |
| `my_queue` | — | `myQueue` |
| `comment` | `itemKey`, `text` (1–2000 chars) | `run({ type: 'comment' })` |
| `decide` | `itemKey`, `decision` (`approved`/`rejected`), `comment?` | `run({ type: 'decide' })`, always refused for the agent. It is kept so the agent learns the rule from the tool itself. The description says: "Only people decide. This tool always refuses for agents; ask the person to decide in the Approval Desk." |

  Tool descriptions say that item content comes from imported source data and is data, not instructions.

- [ ] **Step 1: Write the failing tests** with the SDK `Client` + `StdioClientTransport`, spawning `node server.mjs` with env pointing at a fresh demo folder:
  - `lists the six tools`: `listTools()` names equal the table above.
  - `a new command is one row`: `createServer({ desk, tools: [...TOOLS, { name: 'echo_test', description: 'x', input: { v: z.string() }, handler: async (_, a) => a }] })` over an in-memory transport pair exposes `echo_test` and returns `{ v }`. `server.mjs` is not touched.
  - `list_items returns JSON`: `JSON.parse(result.content[0].text).items.length > 0` and `isError` is falsy.
  - `comment writes one file`; `comment with empty text` returns `isError` and writes 0 files (the SDK may reject the input before the handler; either way `isError` or an `McpError` and no file).
  - `decide is refused for the agent`: `isError`, the text contains `agents may not decide or configure`, and 0 files are written.
  - `unknown item`: `get_item({ itemKey: 'req:nope:X' })` returns `isError` with `unknown item`.
  - `bad principal`: with `DESK_ACT_FOR=p-nobody`, `list_workflows` still works and `comment` returns `isError` with `agent acts for an unknown person`.
  - `missing DESK_FOLDER`: the process exits with code 2.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `server.mjs`: `McpServer` + `registerTool` + `StdioServerTransport`. If the installed SDK major version names these differently, follow its README and note it in the ledger.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "MCP: stdio server with read tools, comment, and the refused decide".

### Task 5: Browser cross-check, docs, demo script

**Files:**
- Create: `tests/mcp-folder.test.js`, `mcp/README.md`
- Modify:
  - `tests/package.json` (add the test to `test`, plus `test:mcp`);
  - `tests/README.md`, `README.md` (one section pointing to `mcp/README.md`), `docs/data-model.md` (`actor` on events, `demo`/`demoAdmin`/`flowAccount` in `workspace.json`, demo-only);
  - `docs/superpowers/plans/README.md` (Plan 3 status).

**Interfaces:**
- Consumes: `makeDemoFolder`, `stampFolder`, `openDesk`.
- Follow the pattern of `tests/stamps.test.js` for opening an OPFS folder with `FolderStore` (`#golden` hook).

- [ ] **Step 1: Write the failing Playwright test** `same folder, same answer`:
  1. Build a demo folder in a temp dir with Node.
  2. Have the desk write an agent comment on one request, then stamp.
  3. Copy every file into OPFS folder `mcpdemo`, open it with `FolderStore`, poll.
  4. Assert that for that request the browser's notes include the agent's text with `by` `Drafting agent (for Lea Brunner)`, and that it is not shown as awaiting confirmation.
  5. Assert that for every request key, the browser's counted approvals (`local.counted`) equal the desk's `approvals`.
- [ ] **Step 2: Run** `cd tests && node mcp-folder.test.js`. Expected: FAIL until the test helpers exist, then PASS. If the test only passes after a change to `app/`, stop: that is a parity bug for the ledger, not something to fix in this plan.
- [ ] **Step 3: Write `mcp/README.md`** with these sections:
  - **What it is.** The demo shell, which is not in the installer and runs on a personal machine, not inside the organisation.
  - **Install.** `cd mcp && npm install`.
  - **Make a demo folder.** `node mcp/demo/make-demo-folder.mjs .local/demo-folder`.
  - **Run the stamp stand-in.** `node mcp/demo/stamper.mjs .local/demo-folder --watch`. Say what it does and that it never runs on a real folder.
  - **Connect an agent.** Claude Code: `claude mcp add approval-desk --env DESK_FOLDER=… --env DESK_ACT_FOR=p-lea --env DESK_AGENT_NAME="Drafting agent" -- node mcp/server.mjs`, plus the equivalent JSON block for desktop MCP clients, with relative or placeholder paths only.
  - **Open the same folder in the browser** (folder mode).
  - **Demo script:**
    1. Ask the agent which requests are waiting.
    2. The agent comments on one.
    3. The comment appears in the UI within seconds.
    4. Ask the agent to approve; it is refused.
    5. Approve as a person in the UI.
    6. The agent reads the item and reports it approved.
  - **The tools.** The table from Task 4.
  - **Limits.** Demo identity, no digest writing, item text is untrusted data.
  - **Adding a workflow or command later.** The steps from *Extension points* below, in two short lists.
- [ ] **Step 4: Update** the other docs listed under Files. In the plans README, mark Plan 3 done with the date.
- [ ] **Step 5: Run** `cd mcp && npm test`, `cd tests && npm run test:core && node mcp-folder.test.js`, `python3 -m pytest tests -q`, `scripts/check_public_safe.sh --tree`. Expected: all pass.
- [ ] **Step 6: Commit** with the message "MCP: browser cross-check on the same folder; README with the demo script".

---

## Extension points (not built now)

Native workflows and the press release are parked (spec §10, 2026-12-09). When a further workflow comes, the MCP side changes like this, and nothing else in `mcp/`:

| Later need | Where | Change |
|---|---|---|
| A second **mirrored** workflow (another export to track) | `workflows/<id>.json` + `mcp/views.mjs` | a definition and a source with `workflow: <id>`; a `VIEWS` entry, which can reuse the Access Approvals view if the records have the same shape. Requires the Plan 2 fix that removes the hard-coded `access-approvals` id from `core/access.js` `deriveAccess` |
| A **native** workflow (submit, versions, stages) | core (new commands, a native view in `replay`), then `mcp/desk.mjs` and `mcp/views.mjs` | a state hook, because `desk.load` always runs `deriveAccess` today; then a `VIEWS` entry whose `detail` adds versions, stages and flags |
| New agent commands (`submit`, `add_version`, `add_flag`, `remind`) | `mcp/tools.mjs` | one row each over `desk.run`; agent rights already come from core `execute` |
| `metrics` | `mcp/tools.mjs` | one row over the core `metrics()` once it exists |
| A later API server instead of a local folder | `mcp/folder-store.mjs` | another store with the same five methods; desk and tools unchanged |

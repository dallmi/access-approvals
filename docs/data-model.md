# Access Approvals — Data Model

Status: draft, 2026-12-08. Shared by the HTML tool (`app/`) and the Lists/Power Automate fallback (`fallback-lists/`).

The tool **never stores passwords or secrets**. It tracks metadata only: who has access, when credentials were rotated, which requests wait for whom.

## Data flow

1. Source tools (reachable only in the browser, no API) export CSV / XLSX / JSON.
2. A team member imports the export. Each source has a saved **column mapping** that turns raw columns into the normalized fields below. Only mapped columns are kept.
3. The tool combines the latest import of every source with the team's own entries (notes, assignments, roles, decisions) and shows what is due.

## Record kinds (normalized)

### Rotation — "when is the next credential rotation due?"

| Field | Type | Required | Notes |
|---|---|---|---|
| `account` | text | yes | Account name or handle, e.g. `@ceo_company` |
| `platform` | text | recommended | LinkedIn, X, Instagram, TikTok, Facebook, YouTube … |
| `spokesperson` | text | no | Person the account belongs to |
| `owner` | text | no | Person responsible for the rotation |
| `lastRotated` | date | one of the two | Last rotation date |
| `nextDue` | date | one of the two | If missing: `lastRotated` + rotation interval |
| `status` | text | no | Raw status from the source |
| `sourceRef` | text | no | ID in the source tool |
| `safe` | text | no | Vault safe of the account (reminders are grouped by it) |
| `lastModifiedBy` | text | no | Who last changed the vault object; a personnel number (GPN) for a person, a service name for a system (used by the reminder rule, see the directory below) |

### Request — "which access requests wait for approval?"

| Field | Type | Required | Notes |
|---|---|---|---|
| `requestId` | text | recommended | If missing, a key is built from the other fields |
| `account` | text | yes | |
| `platform` | text | recommended | |
| `requestType` | text | no | e.g. New access, Removal, Rotation, Role change |
| `requestedFor` | text | no | Person who should get access |
| `requestedBy` | text | no | |
| `requestedAt` | date | recommended | Used for the age of a request |
| `status` | status | yes | Normalized: `pending`, `approved`, `rejected`, `done`, `other` |
| `approver` | text | no | Current approver in the source tool |
| `dueBy` | date | no | |

### Access — "who has access, and until when?"

| Field | Type | Required | Notes |
|---|---|---|---|
| `person` | text | yes | |
| `account` | text | yes | |
| `platform` | text | recommended | |
| `accessRole` | text | no | e.g. Admin, Editor, Analyst |
| `grantedAt` | date | no | |
| `expiresAt` | date | no | Drives "access expiring" |
| `grantedBy` | text | no | |

### Directory — "who is this personnel number?" (source kind `directory`)

The monthly HR export, imported as a source of kind *People directory (HR)*. Not an item: rows never enter `byKey`, rotations, requests or access; `deriveAccess(...).people` holds the rows of the latest import of each directory source and `directoryOf(view)` (`core/directory.js`) maps `gpnKey` to the person (several sources: the later import wins per GPN). Exactly seven fields are imported; nothing else from the HR file reaches the tool.

| Field | Type | Required | Notes |
|---|---|---|---|
| `gpn` | text | yes | Personnel number. Matching uses `gpnKey`: trimmed, digits only, leading zeros removed (`00123456`, `123456`, `123456.0` are one number); anything else (`PACLI…`, `svc-onboard`) is not a GPN and matches nobody |
| `name` | text | no | |
| `email` | text | yes | Rows without a valid e-mail are dropped, like rows without a GPN |
| `lineManagerGpn`, `lineManagerName` | text | no | |
| `rank`, `division` | text | no | |

`scripts/make_directory_csv.py <hr.parquet> <out.csv> [--month YYYY-MM]` writes this CSV from the consolidated HR parquet (latest month by default) and refuses an output path inside the repository. A new directory source goes stale after 45 days; it does not feed the reminder freshness guard.

### Status normalization (default keywords, whole words, checked top to bottom, editable per source)

| Normalized | Raw values recognised (case-insensitive, whole words) |
|---|---|
| `pending` | pending, awaiting, waiting, in progress, in review, open, offen, requested, submitted, new, draft, on hold — checked first, so "Awaiting approval" is pending |
| `rejected` | rejected, denied, declined, abgelehnt, refused |
| `done` | done, completed, closed, erledigt, resolved, fulfilled, cancelled, revoked |
| `approved` | approved, genehmigt, granted, accepted, freigegeben, bewilligt |
| `other` | anything else |

## Team configuration

| Entity | Fields |
|---|---|
| **Person** | `id`, `name`, `email`, `roles[]` (role ids; `admin` = may change the configuration). Anyone holding a role needs an e-mail: the sign-in is matched by it (`execute` refuses a `person_upsert` with roles and no e-mail) |
| **Role** | `id`, `name`, `description`, `grants[]` — each grant `{ workflow, stage?, match: { <item field>: "*" \| [values] }, missing? }` lets holders decide items of that workflow stage whose fields match (`missing: "match"`: an item without the field matches too). Older roles carry `requestTypes[]`/`platforms[]` (`*` = all) instead; replay turns them into one Access Approvals grant (`decide` stage, request type × platform). The tool keeps both: grants decide, the two lists mirror the Access Approvals grant |
| **Settings** | `defaultRotationDays` (90), `platformRotationDays` (map), `dueSoonDays` (30), `warnDays` (7), `staleAfterDays` (7), `requiredApprovals` (1 or 2), `flowAccounts` (e-mails of the account(s) the Power Automate flows run under; only result files created by them count), `reminderLeadDays` (30), `reminderMaxImportAgeDays` (14), `reminderTeamMailbox` (e-mail address(es) of the team's shared mailbox; empty by default), `baselineDaysToDecision` (`null`; days a decision took in the e-mail process before the tool, entered by hand and shown next to the measured median in the metrics) |
| **Workflow** | definition `{ id, name, origin, kinds[], stages: [{ id, name, required }], approvalMode: "tool" \| "flow" (optional; any other value is a definition error), sod: { noSelfDecision, onePersonOneStage, distinctApprovers } }`. Version 1 is bundled from `workflows/*.json`; every applied `workflow_upsert` (and the older settings `requiredApprovals`/`approvalMode`, which change the Access Approvals definition) adds a version with author and time. An item pins the version current at its import's rule time ("items in flight keep their version"). Role grants live on the roles, not in the definition: a grant change applies immediately, also to items in flight, and is audited in Activity, not in the version history |
| **Recipient group** | replay state `groups[id]` = `{ id, name, description, members: [{ name, email, gpn? }], by, at }`, set whole by `group_upsert`, removed by `group_remove { id }`. Groups are our own distribution lists, built in Settings › People from the HR directory; an account picks them in the account panel as `{ group: id }` in its hand-set list. A list row whose e-mail is empty and whose `person` equals a group name (case-insensitive) expands to the group too. Expansion happens in `resolveRecipients` (de-duplicated by e-mail, `groups: [{ id, name }]` on the result); a missing or empty group counts as nobody, so the next level applies. Ids match `^[a-z0-9-]+$`, names are unique (case-insensitive), members need a valid e-mail. `group_remove` of a group used by a hand-set override is refused (`group is used by: ‹labels›`) and replay marks a racing remove `invalid` / `group-in-use`. A member counts as left when a directory exists and neither its GPN nor its e-mail is in it (shown in the card, not removed). Admin only |
| **Recipient override** | replay state `recipientOverrides[accountKey]` = `{ to: [{ name, email } \| { group }], label, by, at, eventId }`, set by `recipients_set`, removed by `recipients_reset`. Resolution per account (`core/recipients.js`, first level with a To recipient wins, never merged): set by hand, then the recipient list (source kind `recipient`: rows matching `sourceRef`, else `account` (+ `platform` if the row has one), else `safe`), then the rule (setting `reminderRule`: `off` default, `modifier`, `owner`, `both`; the person comes from the HR directory by GPN: `modifier` = the rotation's `lastModifiedBy`, `owner` = the trailing 6 to 10 digits after `-` or `_` in `sourceRef`; `both` lists the modifier first, de-duplicated by e-mail; `rule` on the result is the kind of the first person found; technical IDs and GPNs missing from the directory match nobody), then nobody (the digest uses the team mailbox). CC rows of the list apply at every level except nobody; a CC-only match counts as nobody |
| **Alias** | `alias` → `canonical` account name (joins the same account across tools) |
| **Source** | `id`, `name`, `kind` (rotation/request/access/recipient/directory), `headers[]`, `mapping` (field → column), `rowFilter` (optional list of conditions `{ column, op, value }`, op one of `equals`, `not`, `prefix`, `contains`, `is-true`, `is-false`; all must hold; a column missing from the export blocks the import), `dateFormat`, `statusMap` (raw → normalized), `staleAfterDays` |

Built-in role **Admin** (`admin`): always present, cannot be removed or redefined, grants no decisions, only the right to write configuration events.

Built-in role **Importer** (`importer`, rule R14): always present, cannot be created, changed or removed (`role_upsert`/`role_remove` are refused, replay marks them `invalid/built-in`), grants no decisions and no configuration. An import counts only if its signer holds it at the import's rule time; Admin does not imply it. Importers may still decide on imports made by others. Demo mode has no sign-in and the rule does not apply. In the UI the Import tab is closed to anyone whose "You are" lacks the role.

Default roles (editable): **Social Media Lead** (all types, all platforms), **Security Officer** (all types), **Communications Manager** (New access, Removal), **Platform Admin** (Rotation).

## Bucket rules

- Rotation: `overdue` (< 0 days), `week` (≤ `warnDays`), `month` (≤ `dueSoonDays`), `ok`, `unknown` (no date).
- Request: pending items show their age in days since `requestedAt`; ≥ 7 days is flagged.
- Access: `expired`, `week`, `month`, `ok`, `none` (no expiry date).
- Source is **stale** if its latest import is older than `staleAfterDays`.

## Storage in the synced folder (Option B)

```
<shared folder>/
  workspace.json                      written once when the folder is initialised (demo folders from mcp/demo also carry demo: true, demoAdmin and flowAccount, see below)
  events/<iso>_<person>_<id>.json     one file per team action, never edited
  imports/<sourceId>/<iso>_<person>_<id>.json   normalized import snapshot, never edited
  state/digest.json                   derived summary for Power Automate reminders (overwritten)
  stamps/<eventId>.json               identity stamp per event with the event's content, written by the Power Automate identity stamp flow (later changes update only modifiedBy/modified/versionLabel)
  stamps/import-<importId>.json       identity stamp per import file with the import's content, written by the same flow's second copy (folder imports/)
  stamps/_bootstrap.json              first admins { "admins": [{ email, from?, until? }] }, written by the site owner
```

Event: `{ id, type, at, by, payload, actor? }`. `actor` is written only by agents (the MCP server in `mcp/`): `{ kind: "agent", name, for }`, `for` being the id of the person the agent acts for. `by` then reads `<agent name> (for <person name>)`. The field is informational; who counts is decided by the stamp's sign-in, as for every event. Types: `workspace_initialized` (payload `{}`, written as the first event into a folder without event files; in stamp mode a marker only, it grants nothing), `settings_set`, `workflow_upsert` (payload = a workflow definition; a new version), `source_upsert`, `source_remove`, `person_upsert`, `person_remove`, `role_upsert`, `role_remove`, `alias_set`, `alias_remove`, `recipients_set` (payload `{ accountKey, to: [{ name, email } | { group }], label }`; replaces the account's hand-set reminder recipients, e-mails stored lower-case; admin only), `recipients_reset` (payload `{ accountKey }`; deletes the hand-set entry so the list applies again; admin only), `group_upsert` (payload `{ id, name, description, members }`; admin only), `group_remove` (payload `{ id }`; admin only; invalid with `group-in-use` while an override uses it), `note_added`, `item_assigned`, `decision_recorded`, `approval_requested` (sent to the Power Automate approval flow), `approval_completed` (written by that flow), `reminder_sent` (the send log of the rotation-reminder flow, payload `{ kind: "team" | "held" | "person" | "no-recipient" | "test", group, to[], cc[], itemKeys[] }`; valid only from a flow account or in demo mode, never a command: `execute` refuses it; it sets Last reminded on its items, except `kind: "test"`, which reached nobody real).

Import snapshot: `{ id, sourceId, sourceName, kind, importedAt, importedBy, fileName, rowCount, records[] }`.

Event type `reminder_requested` (use case 1, reminder by hand): payload `{ itemKey, itemKeys, to, cc, note, test, wouldGoTo, requestedBy, accounts: [{ key, account, platform, safe, nextDue, status }] }`, written by the command `remind_now` for one rotation account. It counts only from an admin or an Importer (replay: `not-allowed` otherwise) and only while the setting `reminderSendNow` is `on` (checked by the command). State keeps every request in `reminderRequests` with its validity. The flow *rotation reminder by hand* sends the mail and answers with a `reminder_sent` of kind `manual` (or `test`) carrying `requestEventId`.

`reminder_sent` kinds: `team`, `person`, `no-recipient`, `held`, `test` (weekly reminder flow), `escalation` with `level` 2 or 3 (escalation flow), `manual` with `requestEventId` (reminder by hand). State keeps `level` and `requestEventId` on each entry of `reminders`.

Settings added for these (all `settings_set`): `reminderEscalation` (`off`/`on`, default `off`), `reminderLevel3Days` (default 14), `reminderHeadOfTeam` (e-mail, default empty), `reminderSendNow` (`off`/`on`, default `off`).

Event type `sign_in_check` (payload `{}`): written once by a browser that has no file of its own in the folder yet, so the identity stamp flow has something to stamp. Replay resolves its identity like any event's and gives it no effect on any state; it shows in Activity. The browser keeps, per workspace, the ids of the events it wrote (`aa_sent`) and the confirmed sign-in (`aa_signin`) in its local storage. Both only drive what the UI shows (whose queue, which name in the header); what counts is decided per event by its stamp.

Item keys: `rot:<sourceId>:<accountKey>`, `req:<sourceId>:<requestId>`, `acc:<sourceId>:<person>|<accountKey>|<accessRole>`. `accountKey` = canonical account (after aliases), lowercased, leading `@` removed, plus `|` + lowercased platform.

### `workspace.json` in a demo folder (demo only)

`{ app, version, createdAt }` for every workspace. The demo folder built by `mcp/demo/make-demo-folder.mjs` adds `demo: true`, `demoAdmin` (e-mail the stamp stand-in signs setup events and imports as) and `flowAccount` (e-mail it signs `approval_completed` as). The stamp stand-in `mcp/demo/stamper.mjs` refuses a folder without `demo: true`. The tool itself ignores these three fields; a real workspace never has them.

## Stamps (`stamps/<eventId>.json`) — who really acted

Written **only by the Power Automate identity stamp flow** (`power-automate/identity-stamp-flow.md`), never by the tool. The folder has its own permissions (members read, the flow's account writes). One file per event, named by the event `id`. On create the flow writes the parsed event file into `event` (import stamps: `import`) together with the SharePoint item id; when the file changes later it updates only `modifiedBy`, `modified`, `versionLabel`, `stampedAt` and sets `replaced: true` if the item id differs (file deleted and re-created under the same name). It writes `event` only for an untouched file (version `1.0`, editor = author).

```json
{ "eventId": "k3j9x2ab", "fileName": "<event file name>", "itemId": "417", "createdBy": "anna.keller@example.com", "modifiedBy": "anna.keller@example.com",
  "created": "2026-12-09T10:03:10Z", "modified": "2026-12-09T10:03:10Z", "versionLabel": "1.0", "stampedAt": "2026-12-09T10:05:02Z",
  "event": { "id": "k3j9x2ab", "type": "decision_recorded", "at": "…", "by": "Anna Keller", "payload": { … } } }
```

`createdBy` / `modifiedBy` are the SharePoint sign-ins (e-mail addresses, lower-cased by the flow). Missing `stamps/` folder means no stamps. FolderStore passes every stamp with its body to replay (import stamps can be large).

**The stamp carries the content (ruling R13).** In `stamp` mode, when `stamps[id].event` is an object whose `id` equals the key, that object is the event (`_file` = the stamp's `fileName`); the event file is only shown. A stamp whose `event` (for imports `import`) key is present but unusable (not an object, or an `id` that differs from the key) is a bad stamp: the event is invalid with reason `bad-stamp` (never counted); an import is untrusted (`importTrust` status `invalid`, reason `bad-stamp`) and, like a changed import without content, blocks its source. A stamp without the key keeps the older rules (below). Consequences: a stamp whose file is missing still counts; a file changed after creation keeps the original's effect (identity `changed: true`); files carrying the id under another file name are copies (`State.copies` = `[{ kind: "event" | "import", id, file }]`, shown as conflict, no effect). `State.bodies[eventId]` = the event taken from its stamp. Stamps without a body (older format) keep the earlier rules: the file is the event and a changed file is `tampered`; of several files with one id, only the file the stamp names resolves, the others are copies; with no such file (or no stamp) the id is `conflict` as a whole.

**Event ids** must match `^[a-z0-9]+$` (the flow stamps only those); any other id, or none, is `invalid/bad-id` in every mode and never counts (`State.identity[id].status = "bad-id"`). Ties in the replay order are broken by code point, not by locale.

How the core uses it: `replay(events, workflows, stamps, mode)` computes `State.identity[eventId]` with `resolveIdentity` (`core/identity.js`). `mode` follows the store: `stamp` (synced folder), `author` (lists, `event.account`), `demo`.

| status | when |
|---|---|
| `verified` | stamp present for this very event file (`stamp.fileName`), `createdBy` and a readable `created` present, and either the stamp carries the content (then `changed: true` when `modifiedBy` ≠ `createdBy`, `versionLabel` ≠ `1.0` or `replaced`) or the file is untouched (`modifiedBy` equals `createdBy`, `versionLabel` is `1.0`) (`author` mode: `event.account` present) |
| `pending` | no stamp yet |
| `tampered` | `created` missing or not a readable time, `createdBy` empty, or — stamp without content only — `modifiedBy` differs from `createdBy`, `versionLabel` is not `1.0`, or `replaced` |
| `conflict` | the stamp (without content) was made for a different file than the one the event was read from, or several files carry the id and none is the one a stamp names (no stamp: all copies) |
| `bad-id` | the event id is not `^[a-z0-9]+$` |
| `demo` | demo mode, no sign-in |

An identity holds `email` (trimmed, lower-cased), `personId` (the person whose e-mail matches, using the people applied before the event's rule time, else `null`), `labelMismatch` (the person found by e-mail is not the one the event names, by `payload.byId` or else `by`; for an agent event, `actor.kind` `"agent"` with `actor.for` an existing person and a label ending "(for <that person's name>)", the named person is that principal, so the label matches exactly when the principal signed) and `time` (`stamp.created` when verified, else the event's own `at`). E-mail matching ignores case and spaces. The result depends only on the full sets of events and stamps, so the order in which files arrive does not matter. Identity is computed and shown; which actions count is decided by the rules for decisions and admin rights.

### Validity — which actions count

`replay(events, workflows, stamps, mode, imports)` — `mode` defaults to `stamp` (no stamp = not counted). One pass in `(rule time, id)` order, where rule time is the stamp's `created` (server clock) for verified events and `at` otherwise, so a backdated `at` changes nothing. Rule time needs only the sign-in, so identity, admin rights and people evolve together: each event's sign-in is matched against the people applied before it. `State.validity[eventId] = { status: "valid" | "pending" | "invalid" | "tampered", reason? }` for decisions, `approval_requested`, `approval_completed` and configuration events; `State.invalid` lists the non-valid ones.

- A decision (`decision_recorded`) counts only when valid: sign-in `verified` (or `demo`), counted for the signed-in person (never the label), and `canDecide` (`core/rules.js`) allows it at its rule time, against the people and roles of that time and the import latest at that time. Reasons: `conflict`, `unknown-person`, `unknown-decision`, `unknown-item`, `untrusted-item`, `own-import`, `no-email`, `self`, `already-decided`, `item-closed`, `no-role`, `flow-mode`, `sent-to-flow` (below). Separation-of-duty switches come from the item's pinned definition (`sod`).
- **Trusted imports** (ruling R7). Members can write `imports/`, so in stamp mode decisions are judged only against trusted imports. An import is trusted when `stamps["import-<importId>"]` verifies like an event stamp. With content (`import`, R13) the stamp's content is the import (also for the display: `State.imports` is the list `deriveAccess` should use; demo and author mode: the imports as given), a changed file is flagged (`importTrust[id].changed`) and copies under another file name are listed in `State.copies`. Without content: `fileName` equals the import's real file name (`_file`, set by FolderStore, never persisted), not tampered, `created` readable; of several files with the id only the one the stamp names counts (none or two with that name: `conflict`). Ids must match `^[a-z0-9]+$`. **No fall back (R13):** when a newer import of the source, at or before the decision's rule time and not older than the latest trusted import, exists but is `conflict` or `tampered`, or was deleted while its stamp has no content (source unknown: blocks every source), the reason is `untrusted-item`. Its rule time is the stamp's `created`. `State.importTrust[importId] = { status: "verified" | "pending" | "tampered" | "conflict" | "bad-id" | "demo" | "invalid", email, time, reason? }` (`invalid` carries `reason`: `not-importer` or `bad-stamp`). **Importer rule (R14):** in stamp and author mode a verified import counts only if its signer holds `importer` at its rule time; otherwise it is `invalid` with `reason: "not-importer"` and does not block its source. A decision uses the trusted import of its source latest at the decision's rule time; with none, the reason is `untrusted-item`. **Own import** (ruling R12): when the decider's e-mail signed the import the decision is judged against (stamp `createdBy`; author mode: the list author), the decision or flow response is `invalid/own-import` unless the decider is admin at the rule time. A later import by someone else supersedes it. While some import of that source is still unstamped, a result that import could change (`unknown-item`, `untrusted-item`, `no-role`, `item-closed`, `own-import`) is `pending` instead. The self check takes the union of `requestedFor`/`requestedBy`/`submittedBy` of the item across every trusted import up to the rule time, so an added import never erases the self relation (stamp and author modes; demo mode keeps the latest import only, for golden parity). **What the display uses (final review I1).** The display (`deriveAccess`, so the lists, the digest, the MCP views and the metrics) uses `State.imports`. Outside demo mode it holds only admitted imports: trusted and signed by an Importer, the stamp's content where there is one. Every other import (`pending`, `bad-id`, `conflict`, `tampered`, `invalid/bad-stamp`, `invalid/not-importer`, and copies of an admitted one) is in `State.otherImports`, which only the import history lists, with its pill. A fresh import therefore reaches the lists only once its stamp arrives (the same delay as for decisions); meanwhile the history shows it as *Awaiting confirmation*. Demo mode: `State.imports` holds every import, `State.otherImports` is empty. Author mode trusts an import at its `importedAt` when it carries the list author's e-mail (`account`, set by ListStore from *Created By*), else it is `pending`; demo trusts all.
- **Deleted files** (ruling R9). In stamp mode a stamp for which no file of that id carries its `fileName` is listed in `State.invalid` as `{ eventId, type: "deleted", errors: ["event file missing"] }`, and an import stamp whose import is missing as `{ eventId: <importId>, type: "deleted-import", errors: ["import file missing"] }`; both with `stillCounts: true` when the stamp carries the content (R13), which then still counts. Keys starting with `_` (the bootstrap file) are skipped.
- A stamp whose `created` is not a readable time is `tampered` (events and imports alike, with or without content).
- **Flow mode and sent requests.** A tool decision is `invalid/flow-mode` when the definition version the item pinned (the one current at its import's rule time) has `approvalMode: "flow"`, and `invalid/sent-to-flow` when a valid `approval_requested` for the item exists at its rule time. The first valid `approval_requested` of an item is kept: a later pending, tampered or conflicting one (e.g. written straight into `events/`) never replaces it, so it cannot lift the block; a valid request replaces a non-valid one.
- A flow result (`approval_completed`) counts only when its file was created by an account in `settings.flowAccounts` (else `invalid/not-flow-account`); each response then counts as the responder's own decision, matched by e-mail and checked like a decision.
- Configuration events (`workspace_initialized`, `settings_set`, `workflow_upsert`, `source_*`, `person_*`, `role_*`, `alias_*`, `recipients_*`, `group_*`) are **applied only when valid**: sign-in `verified` and the signed-in person holds `admin` at the event's rule time. Otherwise they are kept, marked and ignored: `pending` (no stamp yet; applied once the stamp arrives), `tampered`, `invalid/conflict`, `invalid/not-admin`, `invalid/no-bootstrap` (stamp mode without `stamps/_bootstrap.json`), `invalid/bootstrap-admin` (removing or re-mailing a bootstrap admin's record), `invalid/last-admin` (the change would leave nobody holding admin), `invalid/built-in` (`role_upsert`/`role_remove` of `admin` or `importer`), `invalid/bad-definition`. People therefore come only from applied person events. Demo mode applies configuration as before.
- First admins (bootstrap, rulings R8 and R10). Stamp mode: only the protected file `stamps/_bootstrap.json`, written by the site owner, names them. Format: `{ "admins": [{ "email": "anna.keller@example.com", "from": "2026-12-09T00:00:00Z", "until": "2027-03-31T00:00:00Z" }] }`, with `from`/`until` optional; a plain string entry is `{ email }` without bounds. FolderStore passes the file as `stamps._bootstrap`; replay never uses a key starting with `_` as an event's stamp. An entry counts for an event whose rule time t satisfies `from <= t < until`. Its e-mail (matched case-insensitively) is then admin whenever its verified sign-in is on the event, including its own first person record. Configuration cannot remove a valid entry's rights (`invalid/bootstrap-admin` for removing or re-mailing that person record). **To remove an admin, the site owner sets `until`; never delete the entry**, or that person's earlier configuration becomes invalid. Entries without e-mail or with unparseable dates are ignored. No valid entry: no admin, every configuration is `invalid/no-bootstrap`. `workspace_initialized` is a marker and grants nothing in stamp mode; the tool writes it only into a folder without any event file. Further admins come only from applied admin configuration (`admin` in a person's roles). The last-admin rule counts the bootstrap entries valid at the event's rule time. Author mode (lists) keeps the earliest of `workspace_initialized` and `person_upsert` by `at`, whose first person record then holds `admin`. Demo enforces nothing. `State.admin = { via, bootstrap: [{ email, from, until }], email, eventId, bound }`. Setup order: the site owner creates `events/`, `imports/`, `stamps/`, `state/` by hand, builds the stamp flows, turns on library versioning, protects `stamps/`, writes `_bootstrap.json`, then initialises the folder in the tool (a folder without event files still counts as new); events written before the flow existed stay `pending` and must be entered again (see `power-automate/identity-stamp-flow.md`, *Setup order*).

### Commands (`core/execute.js`) — every write goes through them

`execute(state, actor, command, { now, newId, setup? }) -> { events, imports? } | { error }` is pure: it checks the command with the actor's *claimed* identity and returns what to write; replay stays the authority on what counts. `actor = { id, name, email, kind: "person" | "agent" | "flow" }`. `executeAll(state, actor, commands, opts)` checks a whole batch against the same state first and returns `{ error, index }` without anything to write if any command is refused (configuration file, settings form, workflow screen: no partial configuration). `checkDecide(cfg, item, personId, workflow, stage, now)` is the decide check shared with the UI, so the buttons and the command agree. `mayConfigure(cfg, actor, now)` is the friendly admin check.

| Command | Who | Writes | Errors (besides validation) |
|---|---|---|---|
| `decide` `{ itemKey, workflow?, stage?, decision, comment? }` | person | `decision_recorded` `{ itemKey, workflow, stage, decision, comment, byId }` | agents/flows refused; `unknown item`, `unknown person`, `unknown decision`; approvals decided via Power Automate (pinned `approvalMode: "flow"`); `already sent to approvers`; `this request is already closed`; `your earlier decision is still waiting for its sign-in check`; then `canDecide`: own request, already decided, no matching role, no e-mail |
| `comment` `{ itemKey, text }` | person or agent | `note_added` | `unknown item`, `write a note first` |
| `assign` `{ itemKey, personId }` (`''` = nobody) | person | `item_assigned` | `only people may do this`, `unknown person` |
| `send_to_flow` `{ itemKey }` | person | `approval_requested` (request fields, approver e-mails, required approvals) | `only people may do this`, `already sent to approvers`, `no approver email found` |
| `import` `{ snapshot, source? }` | person (admin when `source` is set) | an import snapshot, plus `source_upsert` when the mapping changed | `only people may do this`, `only admins may change the configuration`, `unknown source`, `import has no records` |
| configuration: `workspace_initialized`, `settings_set { key, value }`, `workflow_upsert { …definition }`, `source_upsert`/`source_remove`, `person_upsert`/`person_remove`, `role_upsert`/`role_remove`, `alias_set`/`alias_remove`, `recipients_set { accountKey, to, label }`/`recipients_reset { accountKey }`, `group_upsert { id, name, description, members }`/`group_remove { id }` | admin person | the same-named event (payload = the command without `type`) | agents/flows refused; `only admins may change the configuration`; `the admin role is built-in`; `a person holding a role needs an e-mail address`; `each recipient needs an e-mail address or a group`; `each member needs an e-mail address`; `a group with this name exists`; `group is used by: ‹labels›`; definition errors |

The admin check mirrors replay at `now`: demo always passes; a person holding `admin`, a bootstrap e-mail valid now, the author-mode bootstrap e-mail; an empty workspace (no people yet, no person behind the actor) passes so its first record can be written. The UI passes "You are" as the actor; in list mode the configuration check uses the signed-in SharePoint account instead.

### How the UI shows it

Badges on every decision (item drawer) and every row of Activity and the import history (for an import, the history column says only *Not trusted* when it is tampered, a conflict, has a bad id or a bad stamp; Activity and the item drawer give the cause: *Changed after creation*, *Invalid: file copied or id used twice*, *Invalid: unexpected file id*, *Invalid: the sign-in record is damaged*; an import of someone without the Importer role reads *Not from an Importer · ignored* everywhere; a request with a decision recorded here whose sign-in is not confirmed yet shows *Awaiting confirmation* in the Requests table and the drawer): *Awaiting confirmation* (no stamp yet), *Confirmed · e-mail* (verified and counted; demo shows nothing), *Name ≠ sign-in* (the stamp names someone else than "You are"; the decision is attributed to the signed-in person), *Invalid: reason* (rules refused it, with the reason in words), *Changed after creation* (tampered, stamp without content), *File changed after creation · original counts* (`changed`, the stamp's content counts), and *Invalid: file copied or id used twice* on a file listed in `State.copies`. When the stamp carries the content, Activity describes that content, not the file. A stamp whose file is missing is listed in Activity as "file missing — it may still be syncing" (OneDrive can deliver a stamp before its file), or, when the stamp carries the content, with that content and "the confirmed original still counts". Settings lists configuration changes that are not applied. In folder mode the header says that decisions count once the sign-in is confirmed (5–8 minutes); without a valid `stamps/_bootstrap.json` a banner asks the site owner to create it. Settings › Workflows shows per workflow the stages with their role grants, required approvals, separation-of-duty switches, approval mode, the version history with a field-by-field diff (definition changes only; role grant changes apply at once and are audited in Activity), "Who could approve?" for a current request, and the flow accounts; it is read-only ("Only admins can change this.") for anyone who is not admin, editable for everyone in the demo. In folder mode the save messages say that a change or decision counts once the sign-in is confirmed.

## Storage in SharePoint lists (Option A)

Only possible when SharePoint itself serves the tool page (diagnostic Section 2). Same events and snapshots as the folder, as list items. The tool creates the lists on first connect.

| List | One item per | Columns (all text unless noted) | Body |
|---|---|---|---|
| `AA_Events` | event, never edited | Title = event id, `EventType`, `ItemKey`, `EventAt` (ISO), `EventBy`, `Payload` (multi-line, JSON, max 60 000 chars) | — |
| `AA_Imports` | import snapshot, never edited | Title = import id, `SourceId`, `SourceName`, `SourceKind`, `FileName`, `RecordCount` (number), `ImportedAt`, `ImportedBy` | attachment `import.json` = the snapshot |
| `AA_State` | item `digest` | Title | attachment `digest.json` = the digest (overwritten) |

- **Reading.** The tool polls every 15 s with `$filter=Id gt <last seen>` per list, so it only fetches new items. `Id` is always indexed: no list-view-threshold issue.
- **Imports** are written in two steps (item, then attachment). An item without attachment is skipped and retried for 10 minutes, then counted as broken.
- **Identity.** SharePoint fills *Created By* itself. The tool shows it as "signed in as" in Activity and takes the person in front of it from the signed-in e-mail (no name to choose).
- **Hardening (recommended).** In `AA_Events` and `AA_Imports`: List settings → Advanced settings → Item-level permissions → Create and Edit access: **Create items and edit items that were created by the user**. Members can then add entries but not change other people's. Leave `AA_State` at the default: everyone rewrites the digest.

## Digest (`state/digest.json`) — read by the reminder flow

```json
{
  "generatedAt": "2026-12-08T09:00:00Z",
  "generatedBy": "Anna",
  "settings": { "warnDays": 7, "dueSoonDays": 30 },
  "rotations": [ { "account": "", "platform": "", "spokesperson": "", "owner": "", "ownerEmail": "", "nextDue": "2026-12-12", "daysLeft": 4, "bucket": "week" } ],
  "pendingRequests": [ { "requestId": "", "account": "", "platform": "", "requestType": "", "requestedFor": "", "ageDays": 9, "approverRoles": [""], "approverEmails": [""], "assignedTo": "" } ],
  "expiringAccess": [ { "person": "", "account": "", "platform": "", "accessRole": "", "expiresAt": "", "daysLeft": 12, "bucket": "month" } ],
  "staleSources": [ { "name": "", "lastImport": "", "ageDays": 10 } ],
  "teamEmails": [""],
  "rotationReminders": { "mode": "team", "leadDays": 30, "maxImportAgeDays": 14, "teamMailbox": [""], "test": false, "testRecipient": null, "team": { "to": [""], "cc": [], "subjectPrefix": "", "wouldGoTo": "" }, "coverage": { "accounts": 0, "byHand": 0, "byList": 0, "byRule": 0, "none": 0 }, "freshUntil": "2026-12-22", "feedingSources": [ { "name": "", "kind": "rotation", "lastImport": "", "freshUntil": "" } ],
    "groups": [ { "safe": "", "community": null, "to": [], "noAdmins": false, "accounts": [ { "key": "", "account": "", "platform": "", "safe": "", "nextDue": "2026-12-14", "daysLeft": 0, "status": "", "statusRaw": "", "to": [""], "via": "list" } ] } ], "accounts": [] },
  "metrics": { "workflow": "access-approvals", "period": { "from": "2026-09-09", "to": "2026-12-08", "days": 90 },
    "decided": { "total": 12, "approved": 10, "rejected": 2, "viaFlow": 7, "viaTool": 5 },
    "daysToDecision": { "median": 2, "p90": 6, "baseline": 5 },
    "openByAge": { "0-2": 1, "3-7": 2, "8-14": 0, "15+": 1 },
    "peopleInvolved": { "median": 2 },
    "rotations": { "total": 8, "overdue": 1, "onTimeShare": 0.875 },
    "months": [ { "month": "2026-12", "decided": 3, "medianDaysToDecision": 2 } ] }
}
```

`rotationEscalation` (`core/escalation.js`) is a further key, read by the escalation flow only: `{ on, level3Days, headOfTeam, groups }`; while escalation is off, `groups` is empty. A group is `{ level, key, maxDaysLeft, to, cc, kind, subjectPrefix, wouldGoTo, toName, about, intro, accounts }`; the flow keeps the accounts with `Days left <= maxDaysLeft`. Details: `power-automate/rotation-escalation-flow.md`.

`rotationReminders` (Plan 5, `core/reminders.js`) is a new key for the weekly rotation-reminder flow: `freshUntil` is the latest import date plus `maxImportAgeDays`, taken as the oldest over all sources of kind rotation (none: `null`; the flow then holds the reminders); `groups` are by safe in code order (accounts without a safe last), accounts by due date; `accounts` is the flat list; each account carries `to` (names, else e-mails) and `via` (`hand`, `list`, `rule`, `none`). **Person mode** (`reminderRecipients: "person"`, default `team`): `mode` is `person` and `groups` are `[{ key, toName, to, cc, kind: "person" | "no-recipient" | "test", noRecipient, subjectPrefix, wouldGoTo, accounts: [account + alsoTo] }]`, one group per To e-mail (`key`, sorted), then `__none__` (to the team, `noRecipient: true`) for accounts nobody owns, hand-set to nobody included. `cc` = team mailbox + the list's CC rows of the group's accounts, without the To address. An account with two people is in both groups (`alsoTo` names the other). **Test switch** (`reminderTestRecipient`, fail closed: any non-empty value): `test: true`, every group (and `team`, also in team mode) has `to` = the test address, `cc` empty, `subjectPrefix` `"[TEST] "`, `kind: "test"`, and `wouldGoTo` names the real addresses (`"‹to› · cc ‹cc›"`); the flow only sends what the digest says. `team` = `{ to, cc, subjectPrefix, wouldGoTo }` with `to` = the team mailbox, else `teamEmails`. A `reminder_sent` with `kind: "test"` never sets `lastReminded`. `coverage` counts the dated accounts by level (`byHand + byList + byRule + none = accounts`; a hand-set account with nobody counts under `none`). New settings: `reminderTestRecipient` (default empty), `reminderRule` (`off`, default, `modifier`, `owner`, `both`). `metrics` (spec 5.11, `core/metrics.js`) is a new key; every field above it stays as it was. Only items of the workflow `access-approvals` count (an item's workflow comes from its source). A request is decided by the counted entry that made its tally (of the definition version it pinned) reach the required approvals, or by the first counted rejection; that entry's `at` is the close time and its `via` (`tool` or `flow`) feeds `viaTool`/`viaFlow`. `daysToDecision` is in whole days from `requestedAt` to the close date (none without `requestedAt`). `openByAge` counts pending requests not decided here by age in days; a request without a readable `requestedAt` is in no bucket. `peopleInvolved` = distinct people in `State.touch` of the decided requests.

State fields the metrics read: `State.counted[itemKey] = [{ byId, decision, stage, via, eventId, at }]`, the counted decisions and flow responses in pass order, `at` being the rule time (stamp `created` when verified, else the event's `at`); `State.touch[itemKey] = [{ personId, at }]`, everyone who took part in the item: notes and assignments with a verified (or demo) sign-in, valid `approval_requested`, counted decisions and flow responses; the person is the verified signer's person id (its e-mail when no person carries it), in demo mode the named person or else the label.

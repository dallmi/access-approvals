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
| **Person** | `id`, `name`, `email`, `roles[]` (role ids) |
| **Role** | `id`, `name`, `description`, `requestTypes[]` (`*` = all), `platforms[]` (`*` = all) — the role may approve requests that match both lists |
| **Settings** | `defaultRotationDays` (90), `platformRotationDays` (map), `dueSoonDays` (30), `warnDays` (7), `staleAfterDays` (7), `requiredApprovals` (1 or 2) |
| **Alias** | `alias` → `canonical` account name (joins the same account across tools) |
| **Source** | `id`, `name`, `kind` (rotation/request/access), `headers[]`, `mapping` (field → column), `dateFormat`, `statusMap` (raw → normalized), `staleAfterDays` |

Default roles (editable): **Social Media Lead** (all types, all platforms), **Security Officer** (all types), **Communications Manager** (New access, Removal), **Platform Admin** (Rotation).

## Bucket rules

- Rotation: `overdue` (< 0 days), `week` (≤ `warnDays`), `month` (≤ `dueSoonDays`), `ok`, `unknown` (no date).
- Request: pending items show their age in days since `requestedAt`; ≥ 7 days is flagged.
- Access: `expired`, `week`, `month`, `ok`, `none` (no expiry date).
- Source is **stale** if its latest import is older than `staleAfterDays`.

## Storage in the synced folder (Option B)

```
<shared folder>/
  workspace.json                      written once when the folder is initialised
  events/<iso>_<person>_<id>.json     one file per team action, never edited
  imports/<sourceId>/<iso>_<person>_<id>.json   normalized import snapshot, never edited
  state/digest.json                   derived summary for Power Automate reminders (overwritten)
```

Event: `{ id, type, at, by, payload }`. Types: `settings_set`, `source_upsert`, `source_remove`, `person_upsert`, `person_remove`, `role_upsert`, `role_remove`, `alias_set`, `alias_remove`, `note_added`, `item_assigned`, `decision_recorded`.

Import snapshot: `{ id, sourceId, sourceName, kind, importedAt, importedBy, fileName, rowCount, records[] }`.

Item keys: `rot:<sourceId>:<accountKey>`, `req:<sourceId>:<requestId>`, `acc:<sourceId>:<person>|<accountKey>|<accessRole>`. `accountKey` = canonical account (after aliases), lowercased, leading `@` removed, plus `|` + lowercased platform.

## Storage in SharePoint lists (Option A)

Only possible when SharePoint itself serves the tool page (diagnostic Section 2). Same events and snapshots as the folder, as list items. The tool creates the lists on first connect.

| List | One item per | Columns (all text unless noted) | Body |
|---|---|---|---|
| `AA_Events` | event, never edited | Title = event id, `EventType`, `ItemKey`, `EventAt` (ISO), `EventBy`, `Payload` (multi-line, JSON, max 60 000 chars) | — |
| `AA_Imports` | import snapshot, never edited | Title = import id, `SourceId`, `SourceName`, `SourceKind`, `FileName`, `RecordCount` (number), `ImportedAt`, `ImportedBy` | attachment `import.json` = the snapshot |
| `AA_State` | item `digest` | Title | attachment `digest.json` = the digest (overwritten) |

- **Reading.** The tool polls every 15 s with `$filter=Id gt <last seen>` per list, so it only fetches new items. `Id` is always indexed: no list-view-threshold issue.
- **Imports** are written in two steps (item, then attachment). An item without attachment is skipped and retried for 10 minutes, then counted as broken.
- **Identity.** SharePoint fills *Created By* itself. The tool shows it as "signed in as" in Activity and preselects "You are" from the signed-in e-mail.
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
  "teamEmails": [""]
}
```

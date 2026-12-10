# Identity stamp flow (Power Automate)

Status: draft, 2026-12-09 (revised the same day: the stamp carries the content, ruling R13) — not yet tested in the real tenant. Specified in the design, section 5.6.

The tool runs from disk and cannot read who a file was uploaded by. SharePoint can: every file in a document library records *Created By* and *Modified By* from the real Microsoft 365 sign-in. This flow copies those two fields into a small **stamp file** next to the event log. The tool reads the stamps and decides who really acted. The name picked under "You are" is only a label.

**The stamp also carries the content.** Every member can edit, replace, copy or delete files in `events/` and `imports/`. So when a file is created, the flow copies its parsed content into the stamp (`event`, or `import` for import files), and it never changes that copy afterwards. The tool takes the content from the stamp, not from the file: editing, replacing, copying or deleting the file can no longer undo a revocation, a rejection or a closing import. The file is only shown.

Standard connector only: SharePoint. No premium licence, no HTTP trigger.

## How it works

```
Tool: person decides
   └─ writes events/<time>_<person>_<id>.json
        └─ OneDrive syncs the file up to SharePoint (about 2 min)
             └─ Flow: "When a file is created or modified (properties only)" in events/
                  └─ writes stamps/<eventId>.json with the file's content (later changes only update modifiedBy/modified/version)
                       └─ OneDrive syncs the stamp down (about 2 min)
                            └─ the tool shows the action as verified
```

**Expect 5 to 8 minutes** until an action counts. The tool shows it at once as *awaiting confirmation*.

## What the flow writes (`stamps/<eventId>.json`)

The file name is the event id (the `id` inside the event file, not the event file's name).

```json
{
  "eventId": "k3j9x2ab",
  "fileName": "2026-12-09T10-00-00-123Z_anna-keller_k3j9x2ab.json",
  "itemId": "417",
  "createdBy": "anna.keller@example.com",
  "modifiedBy": "anna.keller@example.com",
  "created": "2026-12-09T10:03:10Z",
  "modified": "2026-12-09T10:03:10Z",
  "versionLabel": "1.0",
  "stampedAt": "2026-12-09T10:05:02Z",
  "event": { "id": "k3j9x2ab", "type": "decision_recorded", "at": "2026-12-09T10:00:00.123Z", "by": "Anna Keller", "payload": { "itemKey": "req:portal:REQ-1", "decision": "approved" } }
}
```

E-mail addresses are lower-cased. `itemId` is the SharePoint item id of the file; `event` is the parsed file as it was when the flow first saw it. Only the create branch writes `event`, `itemId`, `createdBy` and `created`; a later change of the file updates only `modifiedBy`, `modified`, `versionLabel` and `stampedAt`, and sets `"replaced": true` when the file was deleted and re-created under the same name (its item id changed).

What the tool does with it:
- The stamp's `event` **is** the event. The file's content is ignored for the rules.
- A file changed after creation (`modifiedBy` ≠ `createdBy`, `versionLabel` ≠ `1.0`, or `replaced`) is shown as *File changed after creation · original counts*; the original keeps its effect.
- A stamp whose file is missing still counts; the tool lists the file as missing.
- A file carrying the same id under another file name is a copy: *Invalid: file copied or id used twice*, no effect.
- A stamp whose `event` (imports: `import`) is present but unreadable (not the parsed file, or with another id) makes the event invalid (*bad-stamp*) and an import untrusted, so the flow must write the body only as the parsed file with its id, as block A does.
- A file without stamp is *awaiting confirmation*. A stamp without `event` (older format, or a file that was already changed when the flow first saw it) follows the old rule: the file is the event, and a changed file is *Changed after creation* and does not count.

## Build it (about 30 minutes)

| # | Action | Settings |
|---|---|---|
| 1 | **SharePoint — When a file is created or modified (properties only)** | Site Address: your site. Library: the library of the shared folder. Folder: `/<Folder>/events`. Under *Settings* of the trigger turn **Concurrency control** on with degree 1: a copy and its original must never be stamped in parallel (each run checks the existing stamp first, and two runs at once could both see none) |
| 2 | **SharePoint — Get file content** | File Identifier: `Identifier` from the trigger |
| 3 | **Compose**, rename to `Event` | `json(base64ToString(body('Get_file_content')?['$content']))` — if that fails with "base64", use `json(body('Get_file_content'))` |
| 4 | **Filter array**, rename to `IdChars` | From: `range(0, length(string(outputs('Event')?['id'])))`. Condition: `contains('abcdefghijklmnopqrstuvwxyz0123456789', substring(string(outputs('Event')?['id']), item(), 1))` is equal to `true` (the id may only contain `a-z` and `0-9`, i.e. `^[a-z0-9]+$`) |
| 5 | **Condition** | `and(not(empty(string(outputs('Event')?['id']))), equals(length(body('IdChars')), length(string(outputs('Event')?['id']))), equals(string(outputs('Event')?['id']), toLower(string(outputs('Event')?['id']))))` is equal to `true`. **No** branch: nothing (not an event, or an id that could name another file) |
| 6 | (Yes) **Compose**, rename to `Stamp` | See block A. Add a second **Compose**, `StampNoBody`: block A without the `event` line |
| 7 | (Yes) **SharePoint — Get files (properties only)** | Library: same library. Filter Query: `FileLeafRef eq '@{outputs('Event')?['id']}.json'`. Folder: `/<Folder>/stamps`. Top Count: 1 |
| 8 | (Yes) **Condition** | `length(body('Get_files_(properties_only)')?['value'])` is greater than `0` |
| 9 | (Yes, Yes) **Get file content** of the existing stamp, **Compose** `Old` = `json(body('Get_file_content_2'))`, then **Condition** | `outputs('Old')?['fileName']` equals this file's name (`triggerOutputs()?['body/{FilenameWithExtension}']`)? **Yes**: **Compose** `StampUpdate` (block B), then **SharePoint — Update file** (File Identifier: `body('Get_files_(properties_only)')?['value'][0]?['{Identifier}']`, File Content: `outputs('StampUpdate')`). **No**: **do nothing** (see below) |
| 10 | (Yes, No) **Condition** `Untouched` | `and(equals(string(triggerOutputs()?['body/{VersionNumber}']), '1.0'), equals(toLower(triggerOutputs()?['body/Editor/Email']), toLower(triggerOutputs()?['body/Author/Email'])))`. **Yes**: **SharePoint — Create file** (Folder Path: `/<Library>/<Folder>/stamps`, File Name: `concat(outputs('Event')?['id'], '.json')`, File Content: `outputs('Stamp')`). **No**: the same **Create file** with File Content `outputs('StampNoBody')` — the file was changed before the flow first saw it, so its content is not trusted; the tool shows it as *Changed after creation* and it never counts |

**The update branch never changes the content.** Block B copies the existing stamp and changes only `modifiedBy`, `modified`, `versionLabel` and `stampedAt`. `event`, `itemId`, `createdBy`, `created` and `fileName` stay as written on create. When the trigger's item id differs from the stamp's `itemId`, someone deleted the file and created a new one under the same name: block B sets `"replaced": true` (and keeps it). Comparing the file name alone would let a re-created file take over the old stamp.

**Copied event ids.** The stamp is named after the id inside the event file, and a stamp records the file name it was made for. If a second event file carries an id that already has a stamp for a different file, the flow skips it and writes nothing (it never overwrites the existing stamp). The tool shows that file as a copy (*Invalid: file copied or id used twice*) and ignores it; the stamped original keeps counting. If someone changes the id inside an existing file, the flow sees a file it has not stamped yet whose version is no longer `1.0`: it writes a stamp without content (`StampNoBody`), which never counts.

The trigger watches `events/` only, so writing into `stamps/` does not start the flow again.

## Second folder: `imports/` (required)

Any member can write files into `imports/`. A forged or edited import (another `requestedFor`, `requestType` or `platform`) could otherwise turn an invalid decision into a valid one. The tool therefore judges decisions only against imports that carry a verified stamp, exactly like events. The tool still *shows* every import at once; only the counting waits for the stamp.

**Choice: a second flow with one trigger on `imports`, including subfolders.** Each source has its own subfolder (`imports/<sourceId>/`), and new sources appear without notice, so one trigger per source folder would miss them. The SharePoint trigger *When a file is created or modified (properties only)* fires for files in subfolders of the folder it watches. Check this in the test run (step 6 under *Test*). If your tenant's trigger does not fire for a file in a subfolder, add one copy of this flow per source folder instead.

Build it as a copy of the first flow (**Save As**), then change only these settings:

| # | Change |
|---|---|
| 1 | Trigger Folder: `/<Folder>/imports`; Concurrency control on, degree 1, for the same reason |
| 3 | `Event` now holds the import file; its `id` is the import id. The same id rule applies (`^[a-z0-9]+$`, steps 4 and 5) |
| 6 | Block A: the key `event` becomes `import` (`"import": "@outputs('Event')"`); `StampNoBody` stays without it |
| 7 | Filter Query: `FileLeafRef eq 'import-@{outputs('Event')?['id']}.json'` |
| 10 | File Name (both Create file actions): `concat('import-', outputs('Event')?['id'], '.json')` |

The stamp is written to `stamps/import-<importId>.json`. Its fields are the same as an event stamp's (block A): `eventId` holds the import id, `fileName` is the import file's name, and `import` holds the parsed import file (all its records; such stamps can be large, which is fine). **The update and overwrite rules are the same**: only `modifiedBy`, `modified`, `versionLabel`, `stampedAt` and `replaced` change later, and if `stamps/import-<importId>.json` already exists for a different `fileName`, the flow writes nothing. The `import-` prefix keeps import stamps apart from event stamps, because event ids never contain `-`.

The trigger watches `imports/` only, so writing into `stamps/` does not start it again.

What the tool does with it:
- An import is **trusted** when its stamp carries the content (`import`) and a readable `created`. The stamp's content is the import, for the rules and for the display; a changed, replaced, copied or deleted file changes nothing (it is shown). A stamp without content (older format) trusts the file only if the file is untouched (`modifiedBy` equals `createdBy`, `versionLabel` is `1.0`) and it is the file the stamp names. Its time for the rules is the stamp's `created`.
- A decision is judged against the trusted import of its source that is latest at the decision's own stamp time. If there is none, the decision is *invalid (untrusted item)*; while an import of that source still waits for its stamp, the decision shows as *awaiting confirmation*.
- **No fall back.** When a newer import of that source (at or before the decision) exists but cannot be trusted — conflict, changed without content in its stamp, or deleted while its stamp has no content — the decision is *invalid (untrusted item)*; it is never judged against the older import. Otherwise deleting or spoiling a closing import would reopen the request. (A deleted import whose stamp has no content does not say its source, so it blocks every source.)
- Whoever signed that import may not decide on it (*invalid (own import)*), unless they are admin at the time of the decision. Otherwise a member could import a changed copy of a request (another type, platform or status) and then approve it. An import by someone else later replaces theirs.
- The self check looks at everyone named as requester (`requestedFor`, `requestedBy`) in every trusted import of the item up to the decision. An added import can never remove that relation.

## Deleted files become visible

`stamps/` is protected, so a stamp outlives a deleted event or import file. A stamp whose file is missing (no file of that id carries the stamp's `fileName`) is listed as a *deleted* event (`event file missing`) or *deleted import*. When the stamp carries the content, the event or import **still counts** and Activity says so ("the confirmed original still counts"). Right after a sync a stamp can arrive a little before its file; that entry disappears once the file is there.

**Block A — `Stamp`** (create branch only):

```json
{
  "eventId": "@{outputs('Event')?['id']}",
  "fileName": "@{triggerOutputs()?['body/{FilenameWithExtension}']}",
  "itemId": "@{triggerOutputs()?['body/ID']}",
  "createdBy": "@{toLower(triggerOutputs()?['body/Author/Email'])}",
  "modifiedBy": "@{toLower(triggerOutputs()?['body/Editor/Email'])}",
  "created": "@{triggerOutputs()?['body/Created']}",
  "modified": "@{triggerOutputs()?['body/Modified']}",
  "versionLabel": "@{triggerOutputs()?['body/{VersionNumber}']}",
  "stampedAt": "@{utcNow()}",
  "event": "@outputs('Event')"
}
```

`"event": "@outputs('Event')"` (without `{ }`) inserts the parsed file as an object, not as text. Check in a test run that the stamp shows `"event": { "id": … }` and not `"event": "{\"id\": …"`. The tool ignores a body whose `id` differs from the stamp's name.

**Block B — `StampUpdate`** (update branch; enter it as one expression):

```
setProperty(setProperty(setProperty(setProperty(setProperty(outputs('Old'),
  'modifiedBy', toLower(triggerOutputs()?['body/Editor/Email'])),
  'modified', triggerOutputs()?['body/Modified']),
  'versionLabel', string(triggerOutputs()?['body/{VersionNumber}'])),
  'stampedAt', utcNow()),
  'replaced', or(equals(outputs('Old')?['replaced'], true), not(equals(string(outputs('Old')?['itemId']), string(triggerOutputs()?['body/ID'])))))
```

If a field name differs in your tenant, open the trigger output of a test run and copy the property name from there. `versionLabel` must read `1.0` for an untouched file; if the connector returns it differently (for example `1`), adjust here (and in step 10) so that an untouched file stamps as `1.0`.

**Library versioning must be on** (library settings › *Versioning settings* › *Create major versions*). Without it `versionLabel` never moves and an edit by the file's own author leaves no trace in the version. As an extra signal, `modified` later than `created` also means the file was changed; check both in the test.

## Protect the stamp folder (required)

Stamps are only worth something if people cannot write them. A site owner can set this without IT:

1. In SharePoint, open the library, select the folder `stamps`, **Manage access**, **Advanced** (opens permission settings).
2. **Stop inheriting permissions** on `stamps`.
3. Remove edit rights from the site members group: give **Members** and **Visitors** **Read** only.
4. Give the account the flow runs under **Contribute** on this folder (it can create and overwrite files, not change permissions).
5. Check with a normal member account: the folder opens, files can be read, but a file cannot be added or edited.

OneDrive then syncs `stamps/` down read-only to the members. The tool never writes into it.

## First admins: `stamps/_bootstrap.json` (required)

Members can edit, delete and copy files in `events/`, so the first admin cannot come from there. The site owner names the first admin(s) in a file in the protected `stamps/` folder:

```json
{ "admins": [
  { "email": "anna.keller@example.com", "from": "2026-12-09T00:00:00Z", "until": "2027-03-31T00:00:00Z" },
  { "email": "jon.meier@example.com", "from": "2027-03-31T00:00:00Z" }
] }
```

`from` and `until` are optional (ISO times). A plain string such as `"anna.keller@example.com"` means the same as an entry without bounds. An entry counts for an event whose server time (the stamp's `created`) is at or after `from` and before `until`. Entries without an e-mail or with an unreadable date are ignored.

## Setup order (site owner)

The flows need the folders to exist, and an event written before its flow ran is never stamped. So the folders come first, by hand, and the tool comes last:

1. In the document library, create the shared folder and in it the four empty subfolders **`events`, `imports`, `stamps`, `state`** by hand. (The tool still treats a folder without event files as new, so creating them first is fine.)
2. Build this flow for `events/` and its copy for `imports/` (sections above).
3. Turn on **library versioning** (major versions).
4. Protect `stamps/` (section *Protect the stamp folder*).
5. Write **`stamps/_bootstrap.json`** with the e-mail addresses (the SharePoint sign-ins) of the first admins.
6. Sync the folder with OneDrive and **initialise it in the tool** (*Connect folder*): it writes `workspace.json`, the `workspace_initialized` marker (grants nothing) and the default roles. Their stamps make them count, because the first admin's sign-in is on them.
7. The first admin creates their own person in Settings with **Admin and Importer**, and adds the people who will import. Admin does not imply Importer: an import counts only if its signer holds the Importer role, so nobody can import until someone has been given it.
8. Run the test below.

**Events written before the flow existed** (or while it was off) have no stamp and stay *awaiting confirmation* forever; the flow does not stamp them retroactively, because it only fires when a file is created or modified. Enter them again in the tool (a new file, so it is stamped). Do not edit the old file to trigger the flow: an edited file is no longer version `1.0` and gets a stamp without content, which never counts.

How it works:
- A listed e-mail is admin whenever its verified sign-in is on a configuration event, including the person's own first person record. The tool's configuration can grant `admin` to further people, but it cannot remove a listed admin: removing or re-mailing their person record is refused (`invalid/bootstrap-admin`).
- **Change the list** by editing the file (site owner only); the tool re-reads it when it changes. To add an admin, add an entry with `from` set to now. **To remove an admin, set `until` on their entry. Never delete the entry**: every event is judged against the list, and a deleted entry would invalidate everything that person configured while they were admin.
- **Missing file, or no valid entry**: nobody is admin and every configuration event is `invalid/no-bootstrap`. Fix it by writing the file; nothing else needs repair.
- Editing, deleting or copying an event file never changes who is admin.

## Residual risk

Whoever owns the flow's account could write stamps. Acceptable and documented for the proof of concept. For operation the flow runs under a dedicated service account, or the check moves to the later server with its own sign-in.

## Test

1. Use the tool as Anna Keller (a person with an e-mail address) and record a decision. Wait for sync.
2. `stamps/<eventId>.json` appears; `createdBy` is Anna's sign-in, `versionLabel` is `1.0`, `modified` equals `created`, `itemId` is set, and `event` holds the event as an object (the same content as the file).
3. Edit the event file by hand with another account: the flow updates the stamp, `modifiedBy`, `modified` and `versionLabel` change (versioning on: `2.0`; `modified` later than `created`), while `event`, `createdBy`, `created` and `itemId` stay as they were. The tool shows *File changed after creation · original counts*, and the decision still counts as before.
4. Copy the event file under another name: no new stamp; the copy is shown as *Invalid: file copied or id used twice*. Delete the original file: the decision still counts and Activity lists the file as missing. Re-create a file with the original name: the stamp gets `"replaced": true`.
5. Import a file in the tool. Wait for sync. `stamps/import-<importId>.json` appears with the import file's name in `fileName` and the records under `import`.
6. Import into a **new** source (a new subfolder of `imports/`). Its stamp must appear too; if it does not, the trigger does not cover subfolders in your tenant (see *Second folder*).

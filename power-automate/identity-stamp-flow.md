# Identity stamp flow (Power Automate)

Status: draft, 2026-12-09 — not yet tested in the real tenant. Specified in the design, section 5.6.

The tool runs from disk and cannot read who a file was uploaded by. SharePoint can: every file in a document library records *Created By* and *Modified By* from the real Microsoft 365 sign-in. This flow copies those two fields into a small **stamp file** next to the event log. The tool reads the stamps and decides who really acted. The name picked under "You are" is only a label.

Standard connector only: SharePoint. No premium licence, no HTTP trigger.

## How it works

```
Tool: person decides
   └─ writes events/<time>_<person>_<id>.json
        └─ OneDrive syncs the file up to SharePoint (about 2 min)
             └─ Flow: "When a file is created or modified (properties only)" in events/
                  └─ writes stamps/<eventId>.json   (overwrites it on every later change)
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
  "createdBy": "anna.keller@example.com",
  "modifiedBy": "anna.keller@example.com",
  "created": "2026-12-09T10:03:10Z",
  "modified": "2026-12-09T10:03:10Z",
  "versionLabel": "1.0",
  "stampedAt": "2026-12-09T10:05:02Z"
}
```

E-mail addresses are lower-cased. The tool treats an event as untouched only when `modifiedBy` equals `createdBy` and `versionLabel` is `1.0`; anything else is shown as *tampered*.

## Build it (about 30 minutes)

| # | Action | Settings |
|---|---|---|
| 1 | **SharePoint — When a file is created or modified (properties only)** | Site Address: your site. Library: the library of the shared folder. Folder: `/<Folder>/events` |
| 2 | **SharePoint — Get file content** | File Identifier: `Identifier` from the trigger |
| 3 | **Compose**, rename to `Event` | `json(base64ToString(body('Get_file_content')?['$content']))` — if that fails with "base64", use `json(body('Get_file_content'))` |
| 4 | **Filter array**, rename to `IdChars` | From: `range(0, length(string(outputs('Event')?['id'])))`. Condition: `contains('abcdefghijklmnopqrstuvwxyz0123456789', substring(string(outputs('Event')?['id']), item(), 1))` is equal to `true` (the id may only contain `a-z` and `0-9`, i.e. `^[a-z0-9]+$`) |
| 5 | **Condition** | `and(not(empty(string(outputs('Event')?['id']))), equals(length(body('IdChars')), length(string(outputs('Event')?['id']))), equals(string(outputs('Event')?['id']), toLower(string(outputs('Event')?['id']))))` is equal to `true`. **No** branch: nothing (not an event, or an id that could name another file) |
| 6 | (Yes) **Compose**, rename to `Stamp` | See block A |
| 7 | (Yes) **SharePoint — Get files (properties only)** | Library: same library. Filter Query: `FileLeafRef eq '@{outputs('Event')?['id']}.json'`. Folder: `/<Folder>/stamps`. Top Count: 1 |
| 8 | (Yes) **Condition** | `length(body('Get_files_(properties_only)')?['value'])` is greater than `0` |
| 9 | (Yes, Yes) **Get file content** of the existing stamp, then **Condition** | Existing stamp's `fileName` equals this event file's name (`triggerOutputs()?['body/{FilenameWithExtension}']`)? **Yes**: **SharePoint — Update file** (File Identifier: `body('Get_files_(properties_only)')?['value'][0]?['{Identifier}']`, File Content: `outputs('Stamp')`). **No**: **do nothing** (see below) |
| 10 | (Yes, No) **SharePoint — Create file** | Folder Path: `/<Library>/<Folder>/stamps`. File Name: `concat(outputs('Event')?['id'], '.json')`. File Content: `outputs('Stamp')` |

**Copied event ids.** The stamp is named after the id inside the event file, and a stamp records the file name it was made for. If a second event file carries an id that already has a stamp for a different file, the flow skips it and writes nothing (it never overwrites the existing stamp). The tool refuses both copies anyway: any id that appears in more than one event file is shown as *conflict* and never counts, and a stamp whose `fileName` differs from the event file it is applied to does not verify.

The trigger watches `events/` only, so writing into `stamps/` does not start the flow again.

## Second folder: `imports/` (required)

Any member can write files into `imports/`. A forged or edited import (another `requestedFor`, `requestType` or `platform`) could otherwise turn an invalid decision into a valid one. The tool therefore judges decisions only against imports that carry a verified stamp, exactly like events. The tool still *shows* every import at once; only the counting waits for the stamp.

**Choice: a second flow with one trigger on `imports`, including subfolders.** Each source has its own subfolder (`imports/<sourceId>/`), and new sources appear without notice, so one trigger per source folder would miss them. The SharePoint trigger *When a file is created or modified (properties only)* fires for files in subfolders of the folder it watches. Check this in the test run (step 5 under *Test*). If your tenant's trigger does not fire for a file in a subfolder, add one copy of this flow per source folder instead.

Build it as a copy of the first flow (**Save As**), then change only these settings:

| # | Change |
|---|---|
| 1 | Trigger Folder: `/<Folder>/imports` |
| 3 | `Event` now holds the import file; its `id` is the import id. The same id rule applies (`^[a-z0-9]+$`, steps 4 and 5) |
| 7 | Filter Query: `FileLeafRef eq 'import-@{outputs('Event')?['id']}.json'` |
| 10 | File Name: `concat('import-', outputs('Event')?['id'], '.json')` |

The stamp is written to `stamps/import-<importId>.json`. Its fields are the same as an event stamp's (block A): `eventId` holds the import id, and `fileName` is the import file's name. **The overwrite rule is the same**: if `stamps/import-<importId>.json` already exists for a different `fileName`, the flow writes nothing. The tool refuses both copies anyway: an import id that appears in more than one import file is never trusted. The `import-` prefix keeps import stamps apart from event stamps, because event ids never contain `-`.

The trigger watches `imports/` only, so writing into `stamps/` does not start it again.

What the tool does with it:
- An import is **trusted** when its stamp exists for this very file, `modifiedBy` equals `createdBy`, `versionLabel` is `1.0`, `created` is a readable time, and no other import file uses the same id. Its time for the rules is the stamp's `created`.
- A decision is judged against the trusted import of its source that is latest at the decision's own stamp time. If there is none, the decision is *invalid (untrusted item)*; while an import of that source still waits for its stamp, the decision shows as *awaiting confirmation*.
- Whoever signed that import may not decide on it (*invalid (own import)*), unless they are admin at the time of the decision. Otherwise a member could import a changed copy of a request (another type, platform or status) and then approve it. An import by someone else later replaces theirs.
- The self check looks at everyone named as requester (`requestedFor`, `requestedBy`) in every trusted import of the item up to the decision. An added import can never remove that relation.

## Deleted files become visible

`stamps/` is protected, so a stamp outlives a deleted event or import file. A stamp whose event file is missing is listed as a *deleted* event (`event file missing`); a stamp `import-<id>.json` whose import file is missing as a *deleted import*. Right after a sync a stamp can arrive a little before its file; that entry disappears once the file is there.

**Block A — `Stamp`:**

```json
{
  "eventId": "@{outputs('Event')?['id']}",
  "fileName": "@{triggerOutputs()?['body/{FilenameWithExtension}']}",
  "createdBy": "@{toLower(triggerOutputs()?['body/Author/Email'])}",
  "modifiedBy": "@{toLower(triggerOutputs()?['body/Editor/Email'])}",
  "created": "@{triggerOutputs()?['body/Created']}",
  "modified": "@{triggerOutputs()?['body/Modified']}",
  "versionLabel": "@{triggerOutputs()?['body/{VersionNumber}']}",
  "stampedAt": "@{utcNow()}"
}
```

If a field name differs in your tenant, open the trigger output of a test run and copy the property name from there. `versionLabel` must read `1.0` for an untouched file; if the connector returns it differently (for example `1`), adjust here so that an untouched file stamps as `1.0`.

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

Setup order:

1. Set up and test this flow.
2. Protect `stamps/` (section above).
3. **The site owner creates `stamps/_bootstrap.json`** with the e-mail addresses (the SharePoint sign-ins) of the first admins.
4. Initialise the folder in the tool. Its `workspace_initialized` event is only a marker and grants nothing.

How it works:
- A listed e-mail is admin whenever its verified sign-in is on a configuration event, including the person's own first person record. The tool's configuration can grant `admin` to further people, but it cannot remove a listed admin: removing or re-mailing their person record is refused (`invalid/bootstrap-admin`).
- **Change the list** by editing the file (site owner only); the tool re-reads it when it changes. To add an admin, add an entry with `from` set to now. **To remove an admin, set `until` on their entry. Never delete the entry**: every event is judged against the list, and a deleted entry would invalidate everything that person configured while they were admin.
- **Missing file, or no valid entry**: nobody is admin and every configuration event is `invalid/no-bootstrap`. Fix it by writing the file; nothing else needs repair.
- Editing, deleting or copying an event file never changes who is admin.

## Residual risk

Whoever owns the flow's account could write stamps. Acceptable and documented for the proof of concept. For operation the flow runs under a dedicated service account, or the check moves to the later server with its own sign-in.

## Test

1. Use the tool as Anna Keller (a person with an e-mail address) and record a decision. Wait for sync.
2. `stamps/<eventId>.json` appears; `createdBy` is Anna's sign-in.
3. Edit the event file by hand (or have another account touch it): the flow rewrites the stamp, `modifiedBy` or `versionLabel` changes, and the tool shows the action as tampered.
4. Import a file in the tool. Wait for sync. `stamps/import-<importId>.json` appears with the import file's name in `fileName`.
5. Import into a **new** source (a new subfolder of `imports/`). Its stamp must appear too; if it does not, the trigger does not cover subfolders in your tenant (see *Second folder*).

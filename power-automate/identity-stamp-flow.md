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

## Setup order (who becomes admin)

The first admin is whoever signed the workspace's `workspace_initialized` event, as the stamp says. The flow's trigger does not backfill files that existed before the flow, so the order matters:

1. **Set up and test this flow first** (and protect `stamps/`).
2. **Then initialise the folder** in the tool ("Set up this folder?"). The tool writes `workspace_initialized` only into a folder without any event file. Once its stamp arrives (a few minutes), that person is admin and their configuration counts.
3. **Existing folder** (set up before the flow was live): after the flow is live, the intended admin saves a file into `events/` from their own synced folder, named like `2026-12-09T10-00-00-000Z_setup_init0001.json` with the content `{ "id": "init0001", "type": "workspace_initialized", "at": "2026-12-09T10:00:00.000Z", "by": "setup", "payload": {} }`. The tool has no button for this yet. Until a stamped `workspace_initialized` exists, nobody is admin and no configuration counts.
4. **Recovery:** if the first `workspace_initialized` is tampered with or in conflict, it is ignored; re-initialising (step 3) restores an admin. While any `workspace_initialized` still has no stamp, nobody is admin, so a member's own event cannot win the race.

## Residual risk

Whoever owns the flow's account could write stamps. Acceptable and documented for the proof of concept. For operation the flow runs under a dedicated service account, or the check moves to the later server with its own sign-in.

## Test

1. Use the tool as Anna Keller (a person with an e-mail address) and record a decision. Wait for sync.
2. `stamps/<eventId>.json` appears; `createdBy` is Anna's sign-in.
3. Edit the event file by hand (or have another account touch it): the flow rewrites the stamp, `modifiedBy` or `versionLabel` changes, and the tool shows the action as tampered.

# Create the main lists from Excel (no DevTools needed)

Use this route if the browser console is blocked or you prefer clicking. It creates `AA_Rotations`, `AA_Requests` and `AA_Access`. The column headers in the three workbooks are the **internal column names** the flows expect – do not rename them before importing.

| File | Creates list | Excel table |
|---|---|---|
| `AA_Rotations.xlsx` | `AA_Rotations` | `Rotations` |
| `AA_Requests.xlsx` | `AA_Requests` | `Requests` |
| `AA_Access.xlsx` | `AA_Access` | `Access` |

The example rows are fictitious (relative to 2026-12-08) and show the expected value types. Delete them after checking the list.

## Steps per file (≈ 10 min each)

1. Open the SharePoint site → **New → List** (or Microsoft Lists → **+ New list**) → **From Excel**.
2. **Upload file** and pick the workbook. Select the table (`Rotations`, `Requests` or `Access`).
3. Check the column type of every column against the table below and change it where the wizard guessed differently.
4. Name the list exactly `AA_Rotations` / `AA_Requests` / `AA_Access` → **Create**.

| Column | Type to choose |
|---|---|
| `Title` | becomes the list's Title column (shown as the item link). If the wizard keeps its own Title column instead, leave it – the flows fill it. |
| `ItemKey`, `account`, `platform`, `spokesperson`, `owner`, `status` (rotations), `sourceRef`, `requestId`, `requestType`, `requestedFor`, `requestedBy`, `approver`, `person`, `accessRole`, `grantedBy`, `assignedTo`, `sourceName` | Single line of text |
| `lastRotated`, `nextDue`, `requestedAt`, `dueBy`, `grantedAt`, `expiresAt` | Date and time (set *Include time* = **No** afterwards) |
| `lastImportedAt` | Date and time (with time) |
| `status` (requests) | Choice: `pending`, `approved`, `rejected`, `done`, `other` |
| `approvalState` (requests) | Choice: `notStarted`, `inProgress`, `decided`, `timedOut`, `noApprover` |
| `inLatestImport` | Yes/No (if the wizard does not offer it, create it as text and change it to Yes/No afterwards – or let `provision-lists.js` add it) |

## Fix-ups after creating (≈ 5 min per list)

List **Settings** (gear) → **List settings**:
1. **Title** column → *Require that this column contains information* = **No** (the import flow does not always fill it). Optionally rename it to `Label`.
2. **ItemKey** → *Enforce unique values* = **Yes** (this also indexes it). The import flow relies on it.
3. Each date-only column → *Date and Time Format* = **Date Only**.
4. `status` / `approvalState` (requests) → make sure **all** choice values listed above exist (the wizard only adds values that appear in the example rows: all five `status` values are in the examples, but `timedOut` and `noApprover` must be added to `approvalState` by hand). Default value of `approvalState` = `notStarted`; of `inLatestImport` = **Yes**.
5. Delete the example rows.

Display names may be changed later (e.g. `nextDue` → "Next due"); the internal names stay. **Do not delete and re-create a column** – that changes its internal name and breaks the flows.

## The supporting lists

The flows also need `AA_People`, `AA_Roles`, `AA_Settings`, `AA_Aliases`, `AA_ImportLog`, `AA_Notes`, `AA_Decisions` and the `AA_Imports` library. Two options:

- **Preferred:** run `provision-lists.js` once from any machine where the console works. It skips the three lists created here (and only adds missing columns) and creates the rest, including seed data.
- **By hand:** **New → List → Blank list**, then **+ Add column**. Create each column first with the internal name shown (no spaces), then rename the display name if you like.

| List | Columns (internal name – type) |
|---|---|
| `AA_People` | `personName` – text · `email` – text · `roles` – Choice, *allow multiple selections*, *can add values manually*, choices: Social Media Lead, Security Officer, Communications Manager, Platform Admin |
| `AA_Roles` | `roleId` – text · `roleName` – text · `roleDescription` – multiple lines · `requestTypes` – text · `platforms` – text |
| `AA_Settings` | `settingKey` – text (indexed) · `settingValue` – multiple lines (plain text) · `settingDescription` – multiple lines |
| `AA_Aliases` | `alias` – text · `canonical` – text |
| `AA_ImportLog` | `source` – text · `kind` – Choice (rotation, request, access) · `importedAt` – date with time · `importedBy` – text · `fileName` – text · `rowCount`, `createdCount`, `updatedCount`, `skippedCount` – number · `importStatus` – Choice (success, partial, failed) · `message` – multiple lines |
| `AA_Notes` | `ItemKey` – text (indexed) · `noteText` – multiple lines · `authorName` – text (creation date = built-in *Created*) |
| `AA_Decisions` | `ItemKey` – text (indexed) · `requestId` – text · `decision` – Choice (approved, rejected) · `comment` – multiple lines · `decidedBy` – text · `decidedByEmail` – text · `decidedAt` – date with time · `mirroredInSource` – Yes/No (default No) |

Seed rows for `AA_Roles` and `AA_Settings` (keys, default values and the JSON for `source.rotation` / `source.request` / `source.access`) are listed in the `SEED` block of `provision-lists.js`; copy them in by hand if you cannot run the script.

## Limits of this route
- The wizard's type detection varies by tenant version; check every column.
- Lists created from Excel are ordinary lists – there is no live link to the workbook. Re-uploading the workbook creates a **new** list; use the import flow for updates.
- Indexing, unique values and the default view have to be set by hand (the script does this automatically).

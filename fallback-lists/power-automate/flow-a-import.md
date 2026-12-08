# Flow A – Import (export file → lists)

A team member drops an export file into `AA_Imports/rotation/`, `AA_Imports/request/` or `AA_Imports/access/`. The flow reads it, normalizes it with the Office Script, upserts the rows into `AA_Rotations` / `AA_Requests` / `AA_Access` by `ItemKey`, writes a row to `AA_ImportLog` and moves the file to `AA_Imports/_processed/`.

> **Before you build it**
> - DLP: your organisation's data loss prevention policy may block combining **SharePoint** and **Excel Online (Business)** in one flow, or block the Excel connector entirely. You only find out when saving or running the flow. If it is blocked, this route does not work without IT; use the HTML tool or manual entry instead.
> - Ownership: the flow runs under **your** connections. If you leave or your account is disabled, it stops. After it works, open the flow → **Edit** (owners) → add a colleague as **co-owner**. Co-owners can edit and fix it; the connections still belong to you until someone re-creates them under their own account.
> - Office Scripts in flows need a business Microsoft 365 licence and must not be switched off by the admin (Excel → **Automate** tab visible = fine).

## 0 · One-time preparation (≈ 15 min)

1. `provision-lists.js` has created the library `AA_Imports` with the folders `rotation`, `request`, `access`, `_processed`, `_failed`, `_scripts`. (If you used the Excel route, create the library and folders by hand: **New → Document library** named `AA_Imports`, then **New → Folder** six times.)
2. Upload `power-automate/_parser.xlsx` into the **root** of `AA_Imports`. The flow runs the script against it for CSV and JSON files.
3. Save the Office Script:
   - Open any workbook in Excel on the web → **Automate → New script**.
   - Replace the code with the full content of `office-script-normalize.ts`. Rename the script to **AA Normalize** → **Save script**.
   - Store it on the site so it does not depend on your OneDrive: in the code editor choose **… (More options) → Save as**, pick the site and `AA_Imports/_scripts`. If your Excel does not offer that, copy `AA Normalize.osts` from your OneDrive folder `Documents/Office Scripts` into `AA_Imports/_scripts` (OneDrive web → select file → **Copy to**).
   - Fallback if neither works: use the action **Run script** (script in your OneDrive) instead of **Run script from SharePoint library** below. The flow then depends on your OneDrive.
4. Check the mapping rows `source.rotation`, `source.request`, `source.access` in `AA_Settings`. The value is JSON:
   ```json
   {"sourceId":"request","sourceName":"Request export","dateOrder":"DMY",
    "mapping":{"requestId":"Request ID","account":"Account","status":"State", "...":"..."},
    "statusMap":{"Waiting for 2nd approver":"pending"}}
   ```
   `mapping` = data-model field → exact column header in the export (case and extra spaces are ignored). Delete a field from `mapping` if the export does not have it. `dateOrder` = `DMY` (31.12.2026) or `MDY` (12/31/2026) for text dates; real Excel dates and ISO dates (`2026-12-31`) always work. `sourceId` becomes part of every `ItemKey` – **do not change it after the first import**, or every row is created again.

## 1 · Build the flow (≈ 45–60 min)

**Create → Automated cloud flow**, name `AA – Import`, trigger **SharePoint – When a file is created (properties only)**.

Rename every action exactly as written in **bold** (… → **Rename**); the expressions refer to these names. Expressions go into the **fx** box.

### Trigger – SharePoint · *When a file is created (properties only)*
- Site Address: your site · Library Name: `AA_Imports` · Folder: leave empty
- **Settings → Trigger conditions** (add both):
  ```
  @contains(createArray('rotation','request','access'), toLower(split(triggerOutputs()?['body/{Path}'], '/')[sub(length(split(triggerOutputs()?['body/{Path}'], '/')), 2)]))
  ```
  ```
  @contains(createArray('xlsx','csv','json'), toLower(last(split(triggerOutputs()?['body/{FilenameWithExtension}'], '.'))))
  ```
  The first condition reads the name of the folder the file was dropped into (`{Path}` looks like `AA_Imports/request/`), so files in `_processed`, `_failed`, `_scripts` or the root never start the flow.
- **Settings → Concurrency control**: On, Degree of parallelism **1** (two files are processed one after the other; the CSV helper workbook is shared).

### Variables (top level, directly after the trigger)
| Action (Variables · *Initialize variable*) | Name | Type | Value |
|---|---|---|---|
| **Init Result** | `Result` | Object | `{}` |
| **Init Created** | `CreatedCount` | Integer | `0` |
| **Init Updated** | `UpdatedCount` | Integer | `0` |

### Data Operations · *Compose* – **Kind**
```
toLower(split(triggerOutputs()?['body/{Path}'], '/')[sub(length(split(triggerOutputs()?['body/{Path}'], '/')), 2)])
```
### Data Operations · *Compose* – **Ext**
```
toLower(last(split(triggerOutputs()?['body/{FilenameWithExtension}'], '.')))
```
### Data Operations · *Compose* – **ListName**
```
if(equals(outputs('Kind'),'rotation'),'AA_Rotations',if(equals(outputs('Kind'),'request'),'AA_Requests','AA_Access'))
```

### Control · *Scope* – **Try**
Put everything from here to the end of section 1 inside this scope.

1. **SharePoint · Get items** – **Get settings**: List `AA_Settings`, Top Count `500`.
2. **Data Operations · Select** – **SettingsKV**: From `body('Get_settings')?['value']`; Map (key/value mode): `key` → `item()?['settingKey']`, `value` → `item()?['settingValue']`.
3. **SharePoint · Get items** – **Get aliases**: List `AA_Aliases`, Top Count `5000`.
4. **Data Operations · Select** – **AliasPairs**: From `body('Get_aliases')?['value']`; Map: `alias` → `item()?['alias']`, `canonical` → `item()?['canonical']`.
5. **Control · Condition** – **Is text file**: `outputs('Ext')` *is not equal to* `xlsx`
   - **True** branch
     1. **SharePoint · Get file content** – **Get file content**: File Identifier = trigger `Identifier` (`triggerOutputs()?['body/{Identifier}']`); Advanced → Infer Content Type = **No**.
     2. **Excel Online (Business) · Run script from SharePoint library** – **Run script text**: Workbook Location = your site, Workbook Library = `AA_Imports`, Workbook = `/_parser.xlsx` (pick it); Script Location = your site, Script Library = `AA_Imports`, Script = `_scripts/AA Normalize.osts`. Parameters:
        - kind: `outputs('Kind')`
        - settingsJson: `string(body('SettingsKV'))`
        - aliasesJson: `string(body('AliasPairs'))`
        - fileText: `base64ToString(body('Get_file_content')?['$content'])`
     3. **Variables · Set variable** `Result` = `body('Run_script_text')?['result']`
   - **False** branch (xlsx)
     1. **Excel Online (Business) · Run script from SharePoint library** – **Run script xlsx**: same as above, but Workbook = trigger `Identifier` (custom value `triggerOutputs()?['body/{Identifier}']`), fileText left **empty**. If the Workbook box refuses the dynamic value, add **SharePoint · Get file metadata** (File Identifier = `Identifier`) before it and use its **ItemId**/**Id** output instead.
     2. **Variables · Set variable** `Result` = `body('Run_script_xlsx')?['result']`
6. **Control · Condition** – **Import ok**: `variables('Result')?['ok']` *is equal to* `true` (expression `true`).
   - **False** branch (mapping does not match the file – nothing was written):
     1. **SharePoint · Create item** – List `AA_ImportLog`: Label `triggerOutputs()?['body/{FilenameWithExtension}']`, source `variables('Result')?['sourceName']`, kind Value `outputs('Kind')`, importedAt `utcNow()`, importedBy `triggerOutputs()?['body/Author/DisplayName']`, fileName `triggerOutputs()?['body/{FilenameWithExtension}']`, rowCount `0`, importStatus Value `failed`, message `variables('Result')?['message']`.
     2. **SharePoint · Move file** – File to Move = `Identifier`, Destination Folder `/AA_Imports/_failed`, If another file is already there = *Move with a new name*.
     3. **Control · Terminate** – Status *Failed*, Message `variables('Result')?['message']`.
   - **True** branch: continue with step 7 inside this branch.
7. **Data Operations · Compose** – **Records**: `json(variables('Result')?['recordsJson'])`
8. **SharePoint · Send an HTTP request to SharePoint** – **Get existing**
   - Method `GET` · Uri `_api/web/lists/getbytitle('@{outputs('ListName')}')/items?$select=Id,ItemKey,inLatestImport&$top=5000`
   - Headers: `Accept` = `application/json;odata=nometadata`
9. **Control · Apply to each** – **For each record**: input `outputs('Records')`. Settings → Concurrency control On, degree `5`.
   1. **Data Operations · Filter array** – **Find existing**: From `body('Get_existing')?['value']`; condition `item()?['ItemKey']` *is equal to* `items('For_each_record')?['ItemKey']`.
   2. **Data Operations · Compose** – **Payload**:
      ```
      setProperty(setProperty(setProperty(items('For_each_record'), 'sourceName', variables('Result')?['sourceName']), 'lastImportedAt', utcNow()), 'inLatestImport', true)
      ```
   3. **Control · Condition** – **Exists**: `length(body('Find_existing'))` *is greater than* `0`
      - **True**: **SharePoint · Send an HTTP request to SharePoint** – **Update row**: Method `POST`, Uri `_api/web/lists/getbytitle('@{outputs('ListName')}')/items(@{first(body('Find_existing'))?['Id']})`, Headers `Accept` = `application/json;odata=nometadata`, `Content-Type` = `application/json;odata=nometadata`, `IF-MATCH` = `*`, `X-HTTP-Method` = `MERGE`; Body `outputs('Payload')`. Then **Variables · Increment variable** `UpdatedCount` by 1.
      - **False**: **SharePoint · Send an HTTP request to SharePoint** – **Create row**: Method `POST`, Uri `_api/web/lists/getbytitle('@{outputs('ListName')}')/items`, same `Accept` and `Content-Type` headers; Body `outputs('Payload')`. Then **Increment variable** `CreatedCount` by 1.
   The record already uses the lists' internal column names (`account`, `nextDue`, `status`, `ItemKey`, `Title` …), so no per-column mapping is needed here. Columns the import does not own (`assignedTo`, `approvalState`) are never sent and therefore never overwritten.
10. **Data Operations · Select** – **CurrentKeys**: From `outputs('Records')`; switch Map to text mode; value `item()?['ItemKey']`.
11. **Data Operations · Filter array** – **No longer in export**: From `body('Get_existing')?['value']`; Edit in advanced mode:
    ```
    @and(greater(variables('Result')?['recordCount'], 0), equals(item()?['inLatestImport'], true), startsWith(item()?['ItemKey'], concat(substring(outputs('Kind'), 0, 3), ':', variables('Result')?['sourceId'], ':')), not(contains(body('CurrentKeys'), item()?['ItemKey'])))
    ```
12. **Control · Apply to each** – **For each old row** over `body('No_longer_in_export')` → **Send an HTTP request to SharePoint** – **Flag old row**: same method and headers as *Update row*, Uri `_api/web/lists/getbytitle('@{outputs('ListName')}')/items(@{items('For_each_old_row')?['Id']})`, Body `{"inLatestImport": false}`. Rows are flagged, never deleted.
13. **SharePoint · Create item** – **Log import**, List `AA_ImportLog`: Label = file name, source `variables('Result')?['sourceName']`, kind Value `outputs('Kind')`, importedAt `utcNow()`, importedBy `triggerOutputs()?['body/Author/DisplayName']`, fileName `triggerOutputs()?['body/{FilenameWithExtension}']`, rowCount `variables('Result')?['rowCount']`, createdCount `variables('CreatedCount')`, updatedCount `variables('UpdatedCount')`, skippedCount `variables('Result')?['skippedCount']`, importStatus Value:
    ```
    if(or(greater(variables('Result')?['skippedCount'], 0), greater(length(variables('Result')?['missingColumns']), 0)), 'partial', 'success')
    ```
    message `variables('Result')?['message']`.
14. **SharePoint · Move file** – File to Move = `Identifier`, Destination Folder `/AA_Imports/_processed`, *Move with a new name*.

### Control · *Scope* – **Catch** (after **Try**, Settings → *Run after*: only **has failed** and **has timed out**)
1. **SharePoint · Create item** in `AA_ImportLog`: importStatus `failed`, fileName = file name, importedAt `utcNow()`, message:
   ```
   concat('Flow error – open the run: https://make.powerautomate.com/environments/', workflow()?['tags']?['environmentName'], '/flows/', workflow()?['name'], '/runs/', workflow()?['run']?['name'])
   ```
2. **Office 365 Outlook · Send an email (V2)** to `triggerOutputs()?['body/Author/Email']`: subject `Import failed: @{triggerOutputs()?['body/{FilenameWithExtension}']}`, body = the message above.
3. **SharePoint · Move file** to `/AA_Imports/_failed` (*Move with a new name*).

## 2 · Test (≈ 15 min)
1. Save a small export (3–5 rows) as `.xlsx` into `AA_Imports/request/`.
2. Wait 1–5 minutes (the trigger polls), open the run. Check **Run script** → `result`: `ok`, `message`, `headers`, `missingColumns`.
3. Check the list and `AA_ImportLog`. Drop the same file again: rows must be **updated**, not duplicated (`ItemKey` is unique; a duplicate would make the create call fail visibly).
4. Remove one row from the file and drop it again: that row's **In latest import** turns *No*.

## Ready-to-paste prompt for Copilot ("Describe it to design it")
Copilot creates the skeleton quickly; you still have to set the expressions, script parameters and trigger conditions from section 1 by hand and test.

```
Create an automated cloud flow named "AA – Import". Trigger: SharePoint "When a file is created (properties only)" on my site, library "AA_Imports", no folder filter. Then: initialize an Object variable Result, Integer variables CreatedCount and UpdatedCount. Compose "Kind" = name of the parent folder of the file (rotation, request or access). Compose "ListName" = AA_Rotations, AA_Requests or AA_Access depending on Kind. In a scope "Try": get all items from the SharePoint list AA_Settings and select key = settingKey, value = settingValue; get all items from AA_Aliases and select alias, canonical. If the file extension is not xlsx: get the file content and run the Excel Online (Business) action "Run script from SharePoint library" on the workbook /_parser.xlsx in AA_Imports with script "_scripts/AA Normalize.osts", passing kind, settingsJson, aliasesJson and fileText (file content decoded from base64); otherwise run the same script on the uploaded workbook itself. Store the script result in Result. If Result.ok is false, create an item in AA_ImportLog with importStatus failed, move the file to /AA_Imports/_failed and terminate. Otherwise parse Result.recordsJson as JSON, get existing items of ListName with "Send an HTTP request to SharePoint" (select Id, ItemKey, inLatestImport), and for each record either update the existing item with the same ItemKey (HTTP MERGE) or create a new item, counting creates and updates. Afterwards set inLatestImport to false on existing items of this source whose ItemKey is not in the file. Create an item in AA_ImportLog with source, kind, importedAt, importedBy, fileName, rowCount, createdCount, updatedCount, skippedCount, importStatus and message, then move the file to /AA_Imports/_processed. Add a "Catch" scope that runs only if Try failed: log a failed import, email the person who uploaded the file and move the file to /AA_Imports/_failed.
```

## Honest limits
- **Row counts.** Each row costs about 4 flow actions. Microsoft 365 licences include roughly **6,000 Power Platform requests per user per 24 h** (more with Power Automate Premium), so plan for a few hundred rows per file, a few files per day. `Get existing` reads at most **5,000** list items in one page; above that the flow needs paging. Run script: **1,600 calls per user per day**, **120 s** timeout, 5 MB per Excel request – far above what these exports need.
- **CSV.** CSV cannot be opened by the Excel connector, so the flow passes the CSV text to the script, which parses it (delimiter auto-detected, quotes handled). The file must be **UTF-8** (in Excel: *Save as → CSV UTF-8*). Older "CSV (comma delimited)" files in Windows-1252 will show broken umlauts. Alternatively open the CSV in Excel and **save it as .xlsx** before dropping it.
- **JSON** works if it is an array of flat objects (or an object containing such an array). Deeper structures are kept as JSON text and will not map cleanly.
- **Column names change.** If the source tool renames a column, a required field (`account`, `status`, `person` …) is reported as missing, nothing is written, the file goes to `_failed` and the log says which headers were found. Fix the `mapping` JSON in `AA_Settings` and drop the file again. Optional fields that go missing are reported as `partial`.
- **Dates.** Real Excel dates and ISO dates are safe. Text dates follow `dateOrder`; ambiguous files (some rows `03/04/2026`) cannot be resolved automatically. Unreadable dates are left empty and listed in the log message.
- **Protected files.** Workbooks with an encrypting sensitivity label, a password or IRM cannot be read by the Excel connector. Export without protection or save a clean copy.
- **Speed.** The trigger polls; expect 1–5 minutes until the run starts, plus roughly 1–3 seconds per row.
- **Duplicates in one file.** Rows that produce the same `ItemKey` are merged (last row wins) and counted as skipped.
- The script turns the first sheet's used range into an Excel table inside the dropped copy; the original export in the source tool is untouched.
- If `POST … odata=nometadata` is rejected with a "type could not be resolved" error, switch both headers to `application/json;odata=verbose` and add `"__metadata": {"type": "<ListItemEntityTypeFullName>"}` to the body (read the type name once via `GET _api/web/lists/getbytitle('AA_Requests')?$select=ListItemEntityTypeFullName`).

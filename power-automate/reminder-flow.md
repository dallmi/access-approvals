# Reminder flow (Power Automate) for the HTML tool

Status: draft, 2026-12-08 — not yet tested in the real tenant.

The HTML tool only runs while someone has it open. Reminders therefore come from one small Power Automate flow. It reads `state/digest.json`, which the tool rewrites in the shared folder after every import or team action, and emails the team on weekdays.

Standard connectors only (SharePoint, Office 365 Outlook). No premium licence, no IT setup — unless a DLP policy blocks one of them, which shows up when you save the flow.

## Option 1: let Copilot build it (about 10 minutes)

Power Automate → **Create** → **Describe it to design it**, paste:

> Every weekday at 08:00 W. Europe Standard Time, get the file content using path from SharePoint site `<SITE URL>`, file path `<LIBRARY>/<FOLDER>/state/digest.json`. Convert it to JSON with the expression `json(base64ToString(body('Get_file_content_using_path')?['$content']))` in a Compose action named Digest. Filter `outputs('Digest')?['rotations']` to items where `daysLeft` is less than or equal to 7. Filter `outputs('Digest')?['pendingRequests']` to items where `ageDays` is greater than or equal to 7. Filter `outputs('Digest')?['expiringAccess']` to items where `daysLeft` is less than or equal to 14. If any of the three filtered arrays is not empty, create an HTML table for each and send one email (V2) to the addresses in `join(outputs('Digest')?['teamEmails'], ';')` with subject "Access Approvals — what needs attention today" and the three tables in the body.

Then check every action against the manual steps below. Copilot often gets the expressions slightly wrong.

## Option 2: build it by hand (about 25 minutes)

| # | Action | Settings |
|---|---|---|
| 1 | **Recurrence** | Interval 1, Frequency Week, On these days Mon–Fri, At these hours 8, Time zone W. Europe Standard Time |
| 2 | **SharePoint — Get file content using path** | Site Address: your site. File Path: `/<Library>/<Folder>/state/digest.json` (use the folder picker) |
| 3 | **Compose**, rename to `Digest` | `json(base64ToString(body('Get_file_content_using_path')?['$content']))` — if that fails with "base64", use `json(body('Get_file_content_using_path'))` |
| 4 | **Compose**, rename to `Today` | `utcNow('yyyy-MM-dd')` |
| 5 | **Select**, rename to `Rotations` | From: `outputs('Digest')?['rotations']`. Map (switch to text mode): see block A below |
| 6 | **Filter array**, rename to `UrgentRotations` | From: `body('Rotations')`. Condition (advanced): `@lessOrEquals(item()?['Days left'], 7)` |
| 7 | **Filter array**, rename to `OldRequests` | From: `outputs('Digest')?['pendingRequests']`. Condition: `@greaterOrEquals(item()?['ageDays'], 7)` |
| 8 | **Filter array**, rename to `ExpiringAccess` | From: `outputs('Digest')?['expiringAccess']`. Condition: `@lessOrEquals(item()?['daysLeft'], 14)` |
| 9 | **Condition** | `length(body('UrgentRotations'))` + `length(body('OldRequests'))` + `length(body('ExpiringAccess'))` is greater than 0 — use `@greater(add(add(length(body('UrgentRotations')), length(body('OldRequests'))), length(body('ExpiringAccess'))), 0)` |
| 10 | (Yes) **Create HTML table** ×3 | From `body('UrgentRotations')`, `body('OldRequests')`, `body('ExpiringAccess')`. For requests use custom columns: Request = `item()?['requestId']`, Account = `item()?['account']`, Type = `item()?['requestType']`, For = `item()?['requestedFor']`, Days open = `item()?['ageDays']`, Approver roles = `join(item()?['approverRoles'], ', ')` |
| 11 | (Yes) **Office 365 Outlook — Send an email (V2)** | To: `join(outputs('Digest')?['teamEmails'], ';')`. Subject: `Access Approvals — what needs attention today`. Body: see block B. Sensitivity: the team's label for internal mail. Importance: Normal (left empty, the connector sends Low) |

**If the tool stores its data in SharePoint lists**, replace steps 2 and 3. The digest is then the attachment `digest.json` of the item *digest* in the list `AA_State` (untested in the real tenant, 2026-12-08):

| # | Action | Settings |
|---|---|---|
| 2a | **SharePoint — Get items** | List Name: `AA_State`. Filter Query: `Title eq 'digest'`. Order By: `ID`. Top Count: 1 |
| 2b | **SharePoint — Get attachments** | Id: `first(body('Get_items')?['value'])?['ID']` |
| 2c | **SharePoint — Get attachment content** | Id: as in 2b. File Identifier: `first(body('Get_attachments'))?['Id']` |
| 3 | **Compose**, rename to `Digest` | `json(body('Get_attachment_content'))` — if that fails, use `json(base64ToString(body('Get_attachment_content')?['$content']))` |

**Block A — recompute days left every day.** The digest stores `daysLeft` as of the moment it was written. The tool may not be opened for days, so the flow recalculates from the due date:

```json
{
  "Account": "@item()?['account']",
  "Platform": "@item()?['platform']",
  "Spokesperson": "@item()?['spokesperson']",
  "Owner": "@item()?['owner']",
  "Due": "@item()?['nextDue']",
  "Days left": "@div(sub(ticks(item()?['nextDue']), ticks(outputs('Today'))), 864000000000)"
}
```

**Block B — email body** (code view of the body field):

```html
<p>Good morning — this is what needs attention in Access Approvals.</p>
<h3>Rotations due within 7 days or overdue</h3>@{body('Create_HTML_table')}
<h3>Approvals open for 7 days or more</h3>@{body('Create_HTML_table_2')}
<h3>Access expiring within 14 days</h3>@{body('Create_HTML_table_3')}
<p style="color:#7A7870">Data as of @{outputs('Digest')?['generatedAt']} (last change by @{outputs('Digest')?['generatedBy']}). If this date is old, import fresh exports in the tool.</p>
```

## Optional additions

- **Stale data warning.** Add a *Create HTML table* from `outputs('Digest')?['staleSources']` and a heading "Sources that need a fresh export" to the email. Also warn when the digest itself is old: `@less(outputs('Digest')?['generatedAt'], addDays(utcNow(), -3))` means nobody has opened the tool for three days.
- **Mail per approver.** Add *Apply to each* over `body('OldRequests')` → *Send an email (V2)* to `join(item()?['approverEmails'], ';')`. This is noisier, so start with the team email.
- **Teams instead of email.** Use *Microsoft Teams — Post message in a chat or channel* with the same HTML.

## Things to know

- The flow runs under the account of whoever creates it. Add a colleague as **co-owner** (flow details → Owners), so it keeps running when you are away or leave.
- The digest contains names and account handles but no secrets. It sits in the same SharePoint folder as everything else, with the same permissions.
- **Test before switching it on.** Use *Test* → *Manually* once. Check that step 3 returns JSON and that the tables in the email are filled.

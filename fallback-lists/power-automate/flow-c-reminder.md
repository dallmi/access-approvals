# Flow C – Daily reminder (weekdays 08:00)

Every weekday at 08:00 local time the flow collects

- credential rotations that are **overdue** or due within **`warnDays`** (default 7),
- **pending requests older than 7 days**,
- **access expiring within `dueSoonDays`** (default 30) or already expired,

and sends **one HTML e-mail to the team** plus **one e-mail per responsible person** (rotation `assignedTo`, else `owner`; request/access `assignedTo`). Only rows from the latest import (`inLatestImport = Yes`) are considered. If nothing is due, no mail is sent.

> **Before you build it**
> - DLP: your organisation's data loss prevention policy may block **Office 365 Outlook** together with **SharePoint**. You see this when saving.
> - Ownership: mails are sent **from your mailbox** under your connection. Add a colleague as **co-owner**. If a shared team mailbox exists and you have *Send As* rights, you can use **Send an email from a shared mailbox (V2)** instead.
> - Mails contain account names, platforms and dates only – never credentials.

## Build (≈ 45 min)

**Create → Scheduled cloud flow**, name `AA – Daily reminder`. Rename actions exactly as in **bold**.

### Trigger – Schedule · *Recurrence*
Interval `1`, Frequency `Week`, Time zone `(UTC+01:00) Amsterdam, Berlin, Bern, Rome, Stockholm, Vienna` (or yours), On these days `Monday … Friday`, At these hours `8`, At these minutes `0`.

### Base values
1. **Compose** – **TZ**: `W. Europe Standard Time` (must match the time zone above; Windows time-zone name).
2. **Compose** – **Today**: `formatDateTime(convertFromUtc(utcNow(), outputs('TZ')), 'yyyy-MM-dd')`
3. **SharePoint · Get items** – **Get settings**: List `AA_Settings`.
4. **Filter array** ×3 on `body('Get_settings')?['value']`: **S warnDays** (`item()?['settingKey']` equals `warnDays`), **S dueSoonDays** (`dueSoonDays`), **S teamEmails** (`teamEmails`).
5. **Compose** – **WarnDays**: `int(coalesce(first(body('S_warnDays'))?['settingValue'], '7'))`
6. **Compose** – **DueSoonDays**: `int(coalesce(first(body('S_dueSoonDays'))?['settingValue'], '30'))`
7. **SharePoint · Get items** – **Get people**: List `AA_People`.
8. **Filter array** – **People with email**: From `body('Get_people')?['value']`, `item()?['email']` *is not equal to* (empty).
9. **Select** – **PeopleEmails** (text mode): From `body('People_with_email')`, value `item()?['email']`.
10. **Compose** – **TeamTo**:
    ```
    if(empty(trim(coalesce(first(body('S_teamEmails'))?['settingValue'], ''))), join(body('PeopleEmails'), ';'), first(body('S_teamEmails'))?['settingValue'])
    ```

In the expressions below, **`DAYS(x)`** stands for this snippet – paste it with the column name filled in:
```
div(sub(ticks(formatDateTime(convertFromUtc(x, outputs('TZ')), 'yyyy-MM-dd')), ticks(outputs('Today'))), 864000000000)
```
It returns whole days from today to the date in column `x` (negative = in the past). `convertFromUtc` makes sure a date-only value stored as "previous day 23:00 UTC" counts as the right calendar day.

### Rotations
11. **SharePoint · Get items** – **Get rotations**: List `AA_Rotations`, Filter Query `inLatestImport eq 1`, Order By `nextDue`, Top Count `5000`.
12. **Filter array** – **Due rotations**: From `body('Get_rotations')?['value']`, advanced mode:
    ```
    @and(not(empty(item()?['nextDue'])), lessOrEquals(div(sub(ticks(formatDateTime(convertFromUtc(item()?['nextDue'], outputs('TZ')), 'yyyy-MM-dd')), ticks(outputs('Today'))), 864000000000), outputs('WarnDays')))
    ```
13. **Select** – **Rotation rows**: From `body('Due_rotations')`, Map:
    - `Account` → `item()?['account']`
    - `Platform` → `item()?['platform']`
    - `Spokesperson` → `item()?['spokesperson']`
    - `Responsible` → `if(empty(item()?['assignedTo']), item()?['owner'], item()?['assignedTo'])`
    - `Next due` → `formatDateTime(convertFromUtc(item()?['nextDue'], outputs('TZ')), 'yyyy-MM-dd')`
    - `When` → `if(less(DAYS(item()?['nextDue']), 0), concat(string(mul(DAYS(item()?['nextDue']), -1)), ' d OVERDUE'), if(equals(DAYS(item()?['nextDue']), 0), 'due today', concat('in ', string(DAYS(item()?['nextDue'])), ' d')))` *(replace each `DAYS(...)` with the snippet)*

### Requests
14. **SharePoint · Get items** – **Get requests**: List `AA_Requests`, Filter Query `status eq 'pending' and inLatestImport eq 1`, Order By `requestedAt`.
15. **Filter array** – **Old requests**: advanced mode:
    ```
    @and(not(empty(item()?['requestedAt'])), lessOrEquals(div(sub(ticks(formatDateTime(convertFromUtc(item()?['requestedAt'], outputs('TZ')), 'yyyy-MM-dd')), ticks(outputs('Today'))), 864000000000), -7))
    ```
    (age ≥ 7 days = date at least 7 days in the past; requests without a date are not listed.)
16. **Select** – **Request rows**: `Request` → `coalesce(item()?['requestId'], item()?['Title'])`, `Account` → `item()?['account']`, `Platform` → `item()?['platform']`, `Type` → `item()?['requestType']`, `For` → `item()?['requestedFor']`, `Age (days)` → `mul(DAYS(item()?['requestedAt']), -1)`, `Responsible` → `coalesce(item()?['assignedTo'], '')`, `Approval` → `if(equals(item()?['approvalState']?['Value'], 'decided'), 'decided in Lists – mirror in source tool', coalesce(item()?['approvalState']?['Value'], ''))`.

### Access
17. **SharePoint · Get items** – **Get access**: List `AA_Access`, Filter Query `inLatestImport eq 1`, Order By `expiresAt`, Top Count `5000`.
18. **Filter array** – **Expiring access**: as step 12 with `expiresAt` instead of `nextDue` and `outputs('DueSoonDays')` instead of `outputs('WarnDays')`.
19. **Select** – **Access rows**: `Person`, `Account`, `Platform`, `Role` (`accessRole`), `Expires` (`formatDateTime(convertFromUtc(item()?['expiresAt'], outputs('TZ')), 'yyyy-MM-dd')`), `When` (as in step 13 with `expiresAt`, text `EXPIRED` instead of `OVERDUE`), `Responsible` → `coalesce(item()?['assignedTo'], '')`.

### Team mail
20. **Control · Condition** – **Anything due**: `add(add(length(body('Due_rotations')), length(body('Old_requests'))), length(body('Expiring_access')))` *is greater than* `0`. Put steps 21–24 into **True**; leave **False** empty (no mail on quiet days).
21. **Data Operations · Create HTML table** ×3 – **Rotation table**, **Request table**, **Access table**. From (expression, so an empty section shows one "None" row instead of failing):
    ```
    if(empty(body('Rotation_rows')), createArray(json('{"Info":"None"}')), body('Rotation_rows'))
    ```
    (same pattern with `Request_rows`, `Access_rows`), Columns *Automatic*.
22. **Compose** – **TableStyle**: `<table border="1" cellpadding="5" style="border-collapse:collapse;font-family:Segoe UI,Arial,sans-serif;font-size:13px">`
23. **Office 365 Outlook · Send an email (V2)** – **Team mail**: To `outputs('TeamTo')`; Subject `Access approvals – @{add(add(length(body('Due_rotations')), length(body('Old_requests'))), length(body('Expiring_access')))} item(s) need attention – @{outputs('Today')}`; switch the body to code view (`</>`) and paste:
    ```html
    <p style="font-family:Segoe UI,Arial,sans-serif">Daily overview from the team lists (metadata only, no credentials).</p>
    <h3 style="font-family:Segoe UI,Arial,sans-serif;color:#BD000C">Credential rotations overdue or due within @{outputs('WarnDays')} days (@{length(body('Due_rotations'))})</h3>
    @{replace(body('Rotation_table'), '<table>', outputs('TableStyle'))}
    <h3 style="font-family:Segoe UI,Arial,sans-serif;color:#8A6A00">Pending requests older than 7 days (@{length(body('Old_requests'))})</h3>
    @{replace(body('Request_table'), '<table>', outputs('TableStyle'))}
    <h3 style="font-family:Segoe UI,Arial,sans-serif;color:#0C7EC6">Access expiring within @{outputs('DueSoonDays')} days or expired (@{length(body('Expiring_access'))})</h3>
    @{replace(body('Access_table'), '<table>', outputs('TableStyle'))}
    <p style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#605E5C">Decisions taken in the Approvals app must also be entered in the source tool. Data as of the latest import – check AA_ImportLog for its date.</p>
    ```
    Importance: `High` if you like when overdue rows exist: `if(greater(length(body('Due_rotations')), 0), 'High', 'Normal')`.

### Per-owner mail (inside the same **True** branch)
24. **Select** ×3 (text mode) – **Rotation owners** from `body('Rotation_rows')` value `item()?['Responsible']`; **Request owners** from `body('Request_rows')`; **Access owners** from `body('Access_rows')` (same value).
25. **Compose** – **Owners**: `union(body('Rotation_owners'), body('Request_owners'), body('Access_owners'))`
26. **Apply to each** – **For each owner** over `outputs('Owners')`:
    1. **Filter array** – **Owner person**: From `body('People_with_email')`, advanced mode `@equals(toLower(trim(coalesce(item()?['personName'], ''))), toLower(trim(items('For_each_owner'))))`
    2. **Compose** – **OwnerEmail**: `if(contains(items('For_each_owner'), '@'), items('For_each_owner'), coalesce(first(body('Owner_person'))?['email'], ''))` (an owner column that already holds an e-mail address is used directly).
    3. **Condition** – **Has email**: `outputs('OwnerEmail')` *is not equal to* (empty). In **True**:
       - **Filter array** – **My rotations** (from `body('Rotation_rows')`), **My requests** (from `body('Request_rows')`), **My access** (from `body('Access_rows')`), each `item()?['Responsible']` *is equal to* `items('For_each_owner')`.
       - **Create HTML table** ×3 – **My rotation table** etc., From `if(empty(body('My_rotations')), createArray(json('{"Info":"None"}')), body('My_rotations'))` (same for the others).
       - **Send an email (V2)** – **Owner mail**: To `outputs('OwnerEmail')`, Subject `Your access-approval items – @{outputs('Today')}`, body like the team mail but with the three *My … table* outputs.
    Rows without a responsible person appear only in the team mail.

## Test (≈ 10 min)
Use **Test → Manually** with the sample rows from `excel-template/` (they contain an overdue rotation, a pending request older than 7 days and expiring access, relative to 2026-12-08 – shift the dates if you test later). Check the run: the three Filter arrays must have the expected counts. In the first run, open **Get rotations → outputs** once and compare one `nextDue` value with the list (see *Limits*).

## Ready-to-paste prompt for Copilot ("Describe it to design it")
```
Create a scheduled cloud flow named "AA – Daily reminder" that runs every week on Monday to Friday at 08:00 in the W. Europe Standard Time zone. Get all items from the SharePoint list AA_Settings and read the values of the keys warnDays (default 7), dueSoonDays (default 30) and teamEmails. Get all items from AA_People. Get items from AA_Rotations where inLatestImport is true and keep, with a Filter array, those whose nextDue is today plus warnDays or earlier (including overdue). Get items from AA_Requests where status is pending and inLatestImport is true and keep those whose requestedAt is at least 7 days ago. Get items from AA_Access where inLatestImport is true and keep those whose expiresAt is today plus dueSoonDays or earlier. For each of the three results use Select to build readable columns (account, platform, responsible person = assignedTo or owner, date and days left) and Create HTML table. If at least one row exists, send one HTML email with Office 365 Outlook "Send an email (V2)" to teamEmails, or to all e-mails in AA_People if teamEmails is empty, with three sections. Then, for each distinct responsible person, look up the e-mail address in AA_People by personName and send that person an email with only their rows.
```
Copilot usually builds the date logic with `addDays` comparisons in the Get items filter; that also works, but keep the *Filter array* steps from this guide so that the bucket rules match the HTML tool.

## Honest limits
- **Date-only columns** are stored as midnight in the site's time zone. Depending on the connector version, `Get items` returns them as `2026-12-12` or as `2026-12-11T23:00:00Z`; the `convertFromUtc` step handles both for time zones east of UTC. If days-left values are off by one, check the raw value in the run history and the `TZ` compose.
- The reminder only reflects the **latest import**. If nobody drops a new export, the mail repeats yesterday's state. Check `AA_ImportLog`.
- `Get items` reads up to 5,000 rows per list here – plenty for this use.
- Per-owner mails need the person's name in `AA_People` to match the name in the export exactly (case-insensitive). Use `AA_Aliases` only for accounts; names must match.
- Outlook may restyle the tables slightly; the colours are inline styles only.

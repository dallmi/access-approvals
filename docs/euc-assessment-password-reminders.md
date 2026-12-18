# EUC assessment: password reminders (Power Automate)

Prepared answers for registering the password reminder flows as an End User Computing application (EUC) in the Inventory Management Tool (IMT). Each answer sits in its own box: on GitHub, the **Copy** button in the top right corner of a box copies exactly that answer.

As of 18.12.2026. Sources: `power-automate/definitions/rotation-exports*.json`, `power-automate/office-scripts/read-export.ts` (version 4), `power-automate/ERINNERUNGEN-AUS-EXPORTEN.md`.

**Scope.** One EUC for the two flows *Approval Desk - password reminders on new export* and *Approval Desk - password reminders on Mondays*, and the Office Script *Access Approvals read export* they both call. The other Approval Desk flows (approvals, reminders, identity stamps, rotation escalation) are not part of this registration.

**Before you paste.** Placeholders in square brackets have to be filled or checked first:

- `[TO FILL]`: a value only you have: names, GPNs, URLs.
- `[TO CONFIRM]`: my best answer from the code; check it before you submit.

| Open item | Where |
|---|---|
| Primary and backup owner with GPN | [Ownership](#primary-owner) |
| Production flow URLs, environment | [Location](#location) |
| Geography of users and data | [Geography](#geography) |
| Confidentiality level, records and retention | [Data classification](#2-data-classification-and-privacy) |
| IDs of CyberArk and the entitlements system, if asked | [Connected applications](#connected-applications) |

---

## 1. Basic information

### EUC name

```text
Approval Desk - Social Media Password Reminders
```

### Tool type

```text
MS Power Automate
```

Additional detail, if the form has a free-text field:

```text
Two Power Automate cloud flows (one starts on a new file in a SharePoint folder, one runs weekly) and one Excel Office Script (TypeScript) that both flows call. Connectors: SharePoint Online, Excel Online (Business), Office 365 Outlook. No premium connectors, no custom connectors, no gateways.
```

### Primary owner

```text
[TO FILL: name, GPN]
```

### Backup owner

```text
[TO FILL: name, GPN]
```

### Business purpose

```text
The passwords of the shared social media accounts stored in CyberArk must be changed every 180 days. The flows remind the people responsible for each account (the Access Admins) in time: one e-mail per person with all their accounts that are due within 30 days or overdue, with the social media team mailbox in copy, repeated weekly until CyberArk shows the change. Accounts that nobody can be reminded about, and gaps in the underlying data, are reported to the team. The flows support the timely rotation of privileged account passwords; they do not change passwords or access rights themselves.
```

### Business capability

```text
[TO CONFIRM: Identity and Access Management / IT Security Operations]
```

### Initiative (e.g. Amplify, Integration)

```text
[TO CONFIRM: Not assigned to an initiative.]
```

### Inputs

```text
1. CyberArk export (Excel, uploaded manually by the social media team to a SharePoint folder): social media accounts with team, safe name, user name, platform address, deleted flag, rotation target date and days until rotation is due. No passwords.
2. Entitlements log export (Excel, uploaded manually by the social media team to the same folder): password-admin entitlements (_PWADM) with first name, last name, e-mail address, employee ID (GPN), status, validity dates and last update date.
3. Send log (JSON file on SharePoint, written by the flows themselves): which reminder went to whom, for which account and due date, and when.
4. Fixed settings inside the flow: look-ahead days, repeat interval, maximum export age, team mailbox, recipient of the data gap report.
```

### Processing

```text
1. The flow lists the six newest Excel files in the exports folder and lets the Office Script read each one: it recognises the export type by its columns, keeps social media accounts that are not deleted, and keeps per person and entitlement only the newest entitlement row if it is active, valid today and has an e-mail address. Notes from the reporting tool saying rows were omitted mark an export as incomplete.
2. Trust checks: if an export is missing, incomplete, unreadable or older than 14 days, or fewer than half of the accounts find an Access Admin, no reminder is sent; the team receives one "reminders on hold" e-mail with the reason.
3. Join: accounts and Access Admins are matched on the safe (SM-<key>-<suffix> to <key>_PWADM).
4. Selection: accounts due within 30 days, overdue or without a due date. A person is not reminded again about the same account and due date within 7 days (based on the send log).
5. The flow sends the e-mails through Outlook and appends every e-mail that was actually sent to the send log.
The logic is deterministic (date and matching rules); there are no estimates, forecasts or AI components.
```

### Outputs

```text
1. Reminder e-mails to Access Admins (one per person, team mailbox in copy).
2. E-mail to the team mailbox for accounts without an Access Admin or without a due date.
3. Data gap report to one fixed recipient: accounts without Access Admin or due date, entitlements without a matching safe, active Access Admins without e-mail address.
4. "Reminders on hold" e-mail to the team mailbox when the exports cannot be trusted.
5. Send log (JSON file on SharePoint), which the Approval Desk tool also displays per account and in its audit report.
In test mode all e-mails go to the tester only, and a separate test send log is used.
```

### Users

```text
Recipients: the Access Admins of the social media accounts and the social media team (team mailbox). Operators: the social media team uploads the two exports; the flow owner maintains the flows and the Office Script. The send log is read by the Approval Desk tool used by the social media team.
```

### Frequency

```text
Weekly, every Monday at 08:00 (Central European time), plus event-driven whenever the social media team uploads a new export to the SharePoint folder. A person receives at most one reminder per account and due date within 7 days.
```

### End date

```text
No planned end date. [TO CONFIRM: review date, e.g. annual review]
```

### Location

```text
Flow "Approval Desk - password reminders on new export": [TO FILL: flow URL]
Flow "Approval Desk - password reminders on Mondays": [TO FILL: flow URL]
Environment: [TO CONFIRM: environment name]
Office Script "Access Approvals read export": stored with the flow owner's Excel Online scripts.
Data: SharePoint exports folder and data folder (send log in state/): [TO FILL: SharePoint URLs]
Source code and documentation: internal Git repository, folder power-automate/.
```

---

## 2. Data classification and privacy

### Confidentiality

```text
[TO CONFIRM: Internal] The data consists of employee names and business e-mail addresses, and the names, safes and rotation dates of corporate social media accounts. No passwords, no client data. The reminder e-mails carry the sensitivity label "Internal". If account and safe names are considered security-relevant, Confidential applies instead.
```

### Client Identifying Data (CID)

```text
No. The flows process no client data. The social media accounts are corporate accounts of the organisation.
```

### Personal data

```text
Yes, employee data only: first and last name, business e-mail address and employee ID (GPN) from the entitlements export. The GPN is used only to find the newest row per person; it does not appear in any output. Names and e-mail addresses appear in the reminder e-mails, the send log and the flow run history. No sensitive personal data.
```

### Integrity (impact of a wrong result)

```text
Low. A wrong result means a reminder is missed, sent late or sent once too often. It does not change any password, account or access right; CyberArk remains the system of record and still shows the due dates. Safeguards: trust checks stop all reminders when an export is missing, incomplete or outdated; failed e-mails are retried by the next run; a test mode sends everything to the tester only.
```

### Records

```text
[TO CONFIRM: No.] The reminder e-mails are operational notifications and follow the retention of the sending mailbox. The send log is an operational log used to avoid duplicate reminders and to show the reminders in the Approval Desk tool; it is not a business record.
```

### Data transfers

```text
Within Microsoft 365 only: SharePoint Online (exports folder and send log) to Excel Online (Office Script, processing in memory, no changes to the workbook) and Outlook (sending e-mails). CyberArk and the entitlements system are not connected: their data arrives only as Excel exports the social media team uploads by hand. No external systems, no data leaves the organisation.
```

### Geography

```text
[TO FILL: countries of the users and recipients, e.g. Switzerland] Data stays in the organisation's Microsoft 365 tenant; source data comes from CyberArk and the entitlements system via manual export.
```

### Connected applications

```text
No direct technical connection to other registered applications. Indirect sources via manual Excel export: CyberArk [TO FILL: SWC/EUC ID, if required] and the entitlements system [TO FILL: SWC/EUC ID, if required].
```

---

## 3. Risk and business impact

### Business criticality (what happens if the flow fails?)

```text
Low. If the flows stop, no reminders go out; passwords are still rotated in CyberArk, and the team can check due dates in the CyberArk report by hand. A failure is visible: the run ends with an error code in Power Automate, or the team receives a "reminders on hold" e-mail. Because reminders start 30 days before the due date, an outage of several days has no effect on rotation.
```

### RTO

```text
Later than 24 hours.
```

### SOX / KPCI

```text
[TO CONFIRM: No.] The flows are not a SOX or key control. They support the rotation of social media account passwords; the control itself (password policy and rotation) lives in CyberArk.
```

### Regulatory impact

```text
No. The flows do not support a regulatory requirement or regulatory reporting.
```

### Management reporting

```text
No. The results are not used for management decisions.
```

### Important Business Service

```text
No.
```

### Model risk (quantitative estimates or forecasts)

```text
No. The flows apply fixed date and matching rules; they produce no estimates, forecasts or scores.
```

### Expected classification

```text
[TO CONFIRM: Nominal]
```

---

## 4. Documents

| Document | Where |
|---|---|
| Description of the business process | This file (Business purpose, Processing); `power-automate/flow-guide/index.html` (overview) |
| Production flow URLs | [Location](#location) |
| Data sources and recipients | [Inputs](#inputs), [Outputs](#outputs), [Users](#users) |
| Data classification | [Section 2](#2-data-classification-and-privacy) |
| Primary and backup owner | [Primary owner](#primary-owner), [Backup owner](#backup-owner) |
| Operating instructions with error handling and recovery | `power-automate/flow-guide/index.html` (When it goes wrong, Go live); setup steps in `power-automate/ERINNERUNGEN-AUS-EXPORTEN.md` |
| Step-by-step description of every flow action | `power-automate/flow-guide/password-reminders-designer.html` (also embedded in the overview) |

### Standard Operating Procedure (short version)

```text
Normal operation: the social media team uploads the CyberArk export and the entitlements log to the exports folder whenever there is a new one; the flows run on upload and every Monday at 08:00. No manual step is needed.
Monitoring: a failed run ends with an error code; untrustworthy exports produce a "reminders on hold" e-mail to the team mailbox.
Error handling:
- NoExport: no readable Excel file in the exports folder. Upload the exports as .xlsx and close them in Excel.
- LogUnreadable: the send log could not be read; nothing was sent. The next run tries again.
- NotAllSent: some e-mails failed. The next run sends exactly the missing ones.
- LogNotWritten: e-mails were sent but not logged. Inform the flow owner before the next run to avoid duplicates.
- Reminders on hold: the reason is in the e-mail; usually a new export has to be uploaded.
Recovery: the flows are generated from versioned definitions with a script and can be recreated at any time; the Office Script is restored from the versioned source. Test mode allows checking a change without e-mails to recipients.
```

---

## 5. Registration steps

1. Open the IMT and choose **Register New EUC**.
2. Choose **MS Power Automate** as tool type.
3. Fill in the questions on purpose, data, owners and risks from the boxes above.
4. Check the EUC classification the IMT works out.
5. Submit the registration.
6. Note the **EUC ID**; it is needed for the Power Platform affirmation.

After registration (or a change of classification), the required controls have to be evidenced within **28 days**; the line manager confirms within **42 days**.

---

## 6. Does this flow meet the EUC criteria?

The EUC decision tree excludes some simple automations, such as pure formatting or e-mail sending without further business logic. These flows contain business logic (matching two data sources, date rules, trust checks, a send log), so registration is expected. If the IMT still classifies them as "Basic", clarify with EUC Governance rather than changing answers.

### Answer to: "Does the flow mainly automate e-mail notifications, SharePoint updates or data processing and reporting?"

```text
Mainly e-mail notifications, driven by data processing: the flow reads two Excel exports from SharePoint, matches social media accounts in CyberArk with their Access Admins from the entitlements log, applies date rules (due within 30 days, at most one reminder per week) and trust checks, then sends reminder e-mails and keeps a send log on SharePoint. It does not change data in any source system.
```

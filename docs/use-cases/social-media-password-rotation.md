# Use case 1: Password-rotation reminders for social-media accounts

Status: 2026-12-10. Stage 1 (CyberArk download alone, team mailbox) is implemented in Plan 5 on branch `approval-desk-plan-5`; stage 2 (plus AGNES, per community) is not built and waits for the AGNES join check. Sources: requirements from the e-mail thread with the governance team, and the column catalogue of two real exports, read on the work machine. No values from those exports are stored here.

## In one paragraph

The social-media governance team keeps the shared logins of its corporate social-media accounts (LinkedIn, Instagram, X, TikTok, WeChat and so on) in the privileged-access vault **CyberArk**. Policy: every password is changed every **180 days**. CyberArk's product team delivers storage and a global Power BI report. It has declared reminders and a team-specific view "best effort", with no owner and no date. **This tool fills that gap.** Most accounts were onboarded in one batch in July 2026, so their first 180-day deadline falls in mid-January 2027. Most passwords were changed by people in late summer 2026; the earliest due date is in January 2027, so the first 30-day reminders fall due in **late December 2026**.

## Requirements (as agreed with the governance team)

| # | Requirement |
|---|---|
| R1 | Track the password expiry of every social-media account |
| R2 | Find the people responsible ("Access Admins") from the entitlement system **AGNES**: members of the community's `PWADM` entitlement |
| R3 | First reminder **30 days** before expiry, then **every 7 days**; keep sending every 7 days while overdue; **stop** once the password is rotated |
| R4 | To: all Access Admins of the community. CC: the team's shared mailbox |
| R5 | The mail shows community, account, expiry date and days left or overdue |
| R6 | Follow changes of Access Admins in AGNES automatically |
| R7 | Tell a real rotation apart from the initial onboarding password |
| R8 | A view for the team with community and Access Admin (CyberArk will not build one) |

## The two exports

Both are manual XLSX exports, sheet `Export`, snapshots without an API.

### A. CyberArk Power BI export (26 columns, A:Z)

A global report covering all teams, not just social media.

| Column | Type | Use |
|---|---|---|
| `VAULTID`, `SAFE`, `FOLDER` | text | Account location. Social-media safes look like `SM-<id>-<suffix>` |
| `NAME (Click to open in CyberArk)` | text | Unique account object name, e.g. `PasswordWallet-linkedin.com-<id>` |
| `DEVICETYPE`, `POLICYID`, `ADDRESS` | text | `ADDRESS` gives the platform (`linkedin.com`, `instagram.com` …) |
| `USERNAME` | text | Readable account name |
| `USER`, `APPROVER` | text (group) | CyberArk groups (`CYBERARK_SM-<id>_USERS`), **not** proven to be the PWADM admins |
| `Team`, `Subteam` | text | Scope filter: team = social media |
| `RotationComplianceStatus` | category | e.g. *Not Expiring Yet*, *Rotation Expired*, *Non-Compliant – Not rotated by a Human nor CyberArk*. The thread also writes `RotationCompliantStatus`; the catalogue confirms **`RotationComplianceStatus`** |
| `CPMApplicable`, `CPMHealthStatus`, `CPMSTATUS` | bool/category | Automatic rotation (CPM). Not used for social media |
| `Deleted`, `DaysBeforeDeletion` | bool / int | Drop deleted accounts |
| `INKA`, `NEWTON_ID`, `COMMENT` | text | Not needed |
| `LASTMODIFIEDBY` | text (user id) | Who changed the password last: a person, the CPM service, or the onboarding technical user |
| `LASTMODIFIEDDATE` | datetime | Last change |
| `RotationTargetDays` | int | Interval. The export contains **90 and 180**; social media must be 180 |
| `RotationTargetDate` | date | Due date |
| `DaysUntilRotationDue` | signed int | Negative = overdue |

### B. AGNES entitlements export (36 columns, A:AJ)

Entitlements for all assets, not just social media. `VALIDTO` is the end of an **entitlement**, not of a password.

| Column | Type | Use |
|---|---|---|
| `IdentityID`, `Identity GPN` | text/ID | Person key. **Keep as text** (leading zeros) |
| `First Name`, `Last Name`, `Email Address` | text | Recipient |
| `PersonaType`, `PersonaSubType` | category | Keep human identities only; drop technical/application identities |
| `AssetInstanceID`, `AssetName`, `AssetID` | text/ID | Asset |
| `AccountType`, `AccountName`, `DN` | text | Not needed |
| `ResourceCategory`, `ResourceType`, `ResourceID`, `AccessReferenceKey` | text/ID | Entitlement identity |
| `AccessRightName` | text | **The entitlement name.** Expected to carry the community and the `PWADM` role (naming convention still to confirm) |
| `VALIDFROM`, `VALIDTO` | datetime | Validity. `9999-12-31` probably means "no end date" (to confirm) |
| `Status` | category | *Active*, *Pending*, *Obsolete*: keep *Active* only |
| `UpdateDate` | datetime | Freshness |
| `DESCRIPTION` | long text | Workflow log, **not** the community description |
| Line manager, OU, business hierarchy, asset/technical owners (≈14 columns) | text | Not needed; **do not import** (personal data) |

## What the two files cover

| Target field | CyberArk | AGNES | Status |
|---|---|---|---|
| Account | `VAULTID`, `SAFE`, `NAME`, `USERNAME` | – | available |
| Platform | `ADDRESS` | – | available (derive) |
| Due date / days left | `RotationTargetDate`, `DaysUntilRotationDue` | – | available |
| Compliance status | `RotationComplianceStatus` | – | available |
| Last change, by whom | `LASTMODIFIEDDATE`, `LASTMODIFIEDBY` | – | available; **meaning open** (R7) |
| Interval | `RotationTargetDays` | – | available; check that it is 180 for social media |
| Community | `SAFE` | `AccessRightName` | **join open** |
| Access Admin + e-mail | (`USER`, `APPROVER` are groups) | `Email Address`, `AccessRightName` | available once the join exists |
| Admin still valid | – | `Status`, `VALIDFROM`, `VALIDTO` | available |
| Reminder log | – | – | **to build** (in the tool) |

## Requirement by requirement: what we can do with the two files

| # | Verdict | How, in this tool |
|---|---|---|
| R1 | **Yes** | Import the CyberArk export as a **Rotation** source. Mapping: `account` ← `USERNAME`, `sourceRef` ← `NAME`, `platform` ← host of `ADDRESS`, `lastRotated` ← `LASTMODIFIEDDATE`, `nextDue` ← `RotationTargetDate`, `status` ← `RotationComplianceStatus`. Keep only rows with team = social media, `SAFE` like `SM-%` and `Deleted` = false. **Gap:** imports have no row filter yet (see *Changes to the tool*). Set `defaultRotationDays` = 180 as a fallback; the source's `RotationTargetDate` wins anyway |
| R2 | **Partly** | Import the AGNES export as an **Access** source: `person` ← `Email Address`, `account` ← community (from `AccessRightName`), `accessRole` ← `PWADM`, `grantedAt` ← `VALIDFROM`, `expiresAt` ← `VALIDTO`. Keep `Status` = Active, human identities only, rows whose `AccessRightName` contains `PWADM`. **Blocked on the SAFE ↔ community join** (see below) |
| R3 | **Yes, with one new piece** | The weekday reminder flow and `state/digest.json` already exist. New: a **weekly** run (e.g. Monday) per community that lists every account with `daysLeft ≤ 30`, overdue ones included. This meets "first mail in the 30-day window, then every 7 days, keep going while overdue". "Stop after rotation" follows from the data: the next import has a new `RotationTargetDate`, so the account drops out. The flow recomputes days left from the due date (block A in `power-automate/reminder-flow.md`) |
| R4 | **Yes, once R2 works** | Recipients = e-mails of the community's valid PWADM members from the latest AGNES import; CC = the shared mailbox (a setting, not in the repo). Needs a digest grouped **per community** instead of one team mail |
| R5 | **Yes** | All fields are there: community (after the join), `USERNAME`/`ADDRESS`, `RotationTargetDate`, days left |
| R6 | **Yes, if AGNES is re-imported** | Recipients are computed at every run from the latest AGNES import. Only as fresh as the export: the tool's stale-source warning must apply (e.g. no mails if the AGNES import is older than 14 days, a warning to the team instead) |
| R7 | **Open, proposed rule** | Primary: trust CyberArk's own `RotationComplianceStatus` (it already has *Not rotated by a Human nor CyberArk*). Secondary check in the tool: a rotation counts only if `LASTMODIFIEDDATE` is after the onboarding date **and** `LASTMODIFIEDBY` is not the onboarding technical user (a list in the settings). CyberArk's team must confirm the rule |
| R8 | **Yes** | The tool itself is the team's view: accounts by community, due bucket, admins, notes, assignments. Filtering by safe and status, which the Power BI report does poorly, comes free |

## With only the two downloads: two stages

We have exactly two files: the CyberArk Power BI download (A) and the AGNES entitlements download (B). `SAFE` is a **column in A**, not a third dataset. No onboarding sheet, no API.

**Stage 1: CyberArk download alone. Possible now.**
Covers R1 (expiry), R3 (30 days, weekly, overdue, stop after rotation), R5 without the community, R8 (team view) and R7 as far as CyberArk's own `RotationComplianceStatus` goes. Recipient: the governance team's shared mailbox instead of the individual Access Admins, i.e. the team chases. One weekly mail with all accounts due within 30 days or overdue, grouped by `SAFE`. This needs only the row filter and the weekly run, and can be ready before the first due date in mid-December 2026.

**Stage 2 is now the per-person design (decided 2026-12-11).** The AGNES join below is no longer the route to recipients: the mail goes to the person the account resolves to, in this order: set by hand, recipient list, rule (last modifier and/or owner GPN looked up in the HR directory), else the team mailbox. Design: [`../superpowers/specs/2026-12-11-reminder-recipients-design.md`](../superpowers/specs/2026-12-11-reminder-recipients-design.md); plan: [`../superpowers/plans/2026-12-11-reminder-recipients.md`](../superpowers/plans/2026-12-11-reminder-recipients.md). Go-live: *Go-live checklist (per person)* below. The text that follows describes the earlier AGNES-based idea and is kept for the join check.

**Stage 2 (earlier idea): plus the AGNES download.**
Adds R2, R4 and R6 (mail to the community's Access Admins, following changes), **if the link between the files is in the data**. First check on the real files, a few minutes in Excel: filter `AccessRightName` in B for the safe id (`SM-<id>`), for the CyberArk group names from `USER`/`APPROVER` in A (`CYBERARK_SM-<id>_…`) and for `PWADM`.
- Found, with one PWADM entitlement per safe → the join is deterministic, and stage 2 needs no manual upkeep.
- Found, but only by community name → a small mapping table SAFE → community in the tool.
- Not found → B cannot tell who administers which account. Stage 2 then needs the onboarding sheet or an extract from CyberArk's team.

Prompt for the agent on the work machine that answers these checks on the real files (counts and patterns only, no personal data): [`work-agent-prompt-excel-checks.md`](work-agent-prompt-excel-checks.md).

## Findings from the real files (2026-12-10)

The agent on the work machine ran the checks in [`work-agent-prompt-excel-checks.md`](work-agent-prompt-excel-checks.md) on both downloads. Counts stay off the repo; the findings:

**Both downloads**
- **Both are capped**: each holds exactly the row limit of the export and warns that rows were omitted. An unfiltered download is therefore incomplete. Downloads must be **scoped before export** (CyberArk: team social media; AGNES: the social-media entitlements).
- Dates are real Excel dates; `Deleted` is a real boolean. Identifiers have leading zeros, so read them as text.

**CyberArk**
- Scope: `Team` = *Social Media* and `SAFE` starting with `SM-` select **exactly the same rows**. Either filter works. `Subteam` is empty for social media.
- Not every social-media safe has a number: some use a text label instead of `SM-<id>-<suffix>`.
- `USER` and `APPROVER` are **empty** for every social-media row, so they cannot link to AGNES.
- Every non-deleted social-media account has `RotationTargetDays` = 180.
- `DaysUntilRotationDue` = `RotationTargetDate` − the download day, so it is stale the next day. The tool recomputes it from the due date.
- R7: `LASTMODIFIEDBY` is either a personal ID or the onboarding technical user (`PACLI…`); no automatic `CPM-` changes. Personal ID ↔ *Not Expiring Yet* and onboarding user ↔ *Non-Compliant – Not rotated by a Human nor CyberArk* match one to one. **CyberArk's own status already separates real changes from onboarding**, so the tool can use it. CyberArk's team should still confirm which audit event proves a successful change.

**AGNES**
- 35 columns, not 36: `AccessReferenceKey` is missing. The file analysed was called *Entitlements Log*; check whether it is the current entitlements or a **change log**.
- **No link to CyberArk**: neither the full `SAFE`, the safe number, `Social` nor a social-media `PWADM` entitlement appears in `AccessRightName`, `AssetName`, `ResourceID` or `DESCRIPTION`. The only `PWADM` hit belongs to something else.
- The latest `UpdateDate` is weeks old. Together with the row cap, this download most likely does not contain the social-media entitlements at all.

**Consequence**
- **Stage 1 is ready to build**: CyberArk download, filter on team, weekly mail to the shared mailbox, CyberArk's status for R7.
- **Stage 2 via `PWADM` is blocked** until we have (1) an AGNES download scoped to the social-media `PWADM` entitlements and (2) the canonical key from safe to `PWADM` entitlement (from AGNES or CyberArk's team). Until then, the **personnel-number route** (next section) can reach individual people: the last modifier and the account owner.

## Update 2026-12-17: the join exists

With a download filtered on `AccessRightName` contains `_PWADM`, the link is in the data: `SAFE` without `SM-` and without the last `-<suffix>` equals `AccessRightName` without `_PWADM`, as exact text, one to one. Almost every account finds at least one active Access Admin with an e-mail address; the few others go to the team mailbox. `IsRowLatest` = 1 does not make the log a clean current state, so the newest row per person and entitlement (`UpdateDate`) decides.

This brings back the original requirement (R2, R4: mail to the Access Admins). It is built as two flows that read both exports from a SharePoint folder, without the tool: [`../../power-automate/ERINNERUNGEN-AUS-EXPORTEN.md`](../../power-automate/ERINNERUNGEN-AUS-EXPORTEN.md). Test mode first; not yet shown in the tool.

## Second route to recipients: personnel numbers (2026-12-10)

Michael's observation on the CyberArk download:
- `NAME (Click to open in CyberArk)` almost always ends in the **personnel number (GPN) of the person the account belongs to**, e.g. `PasswordWallet-linkedin.com-<GPN>`. The safe number in `SM-<GPN>-<suffix>` looks like the same number.
- `LASTMODIFIEDBY` is the **GPN of the person who last changed the account**.
- Senior leaders own several of these accounts. People working for them (assistants, comms staff) can change the accounts on their behalf.

AGNES has `Identity GPN` → `Email Address`, plus `Line Manager GPN` / `Line Manager Email Address`. So two links exist that need no `PWADM` mapping:

| Person | From CyberArk | Via AGNES | Role in the reminder |
|---|---|---|---|
| **Last modifier** | `LASTMODIFIEDBY` (if it is a GPN, not `PACLI…`/`CPM-…`) | `Identity GPN` → e-mail | **Main recipient.** This person changed the password last time and knows how |
| **Account owner** | GPN at the end of `NAME` | `Identity GPN` → e-mail | Not mailed by default (senior leaders). Shown in the tool, optional CC per account |
| **Escalation** | – | `Line Manager Email Address` of the last modifier | Optional, e.g. after 2 overdue reminders |

Proposed recipient rule (to be agreed with the governance team, because it replaces "Access Admins of the community"):
1. To: the last modifier, if active in AGNES with an e-mail. Otherwise the shared mailbox.
2. CC: the shared mailbox, always.
3. Accounts without a GPN (corporate or community accounts with a text-label safe), and accounts last changed by the onboarding user: to the shared mailbox.
4. Later, when the `PWADM` mapping exists: the Access Admins are added. The rule stays the same.

Points to check (prompt: [`work-agent-prompt-gpn-checks.md`](work-agent-prompt-gpn-checks.md)):
- How often `NAME` really ends in a GPN, and whether it equals the number in `SAFE`.
- Whether owner and last modifier are the same person or different (delegates), and how many distinct modifiers there are. A handful of modifiers across many accounts would mean the governance team rotates centrally.
- Whether those GPNs appear in the AGNES download, given the row cap. If not, a download scoped to these GPNs, or any people directory with GPN → e-mail, is enough.

Data minimisation: the tool keeps only GPN, name and e-mail of the people it needs, never the rest of the AGNES row. GPNs and names never go into this repository.

## Stage 1 implemented in Plan 5

Stage 1 is built (Plan 5, Tasks 1-5, 2026-12-10). What the tool does with the CyberArk download alone:

- **Row filter per source** (import wizard, step 4). Conditions `equals`, `is not`, `starts with`, `contains`, `is yes / true`, `is no / false / empty`; all must hold. A filter column that is missing or blank in the export blocks the import (nothing slips through unfiltered). The filter is saved with the source and pre-filled on the next import.
- **Safe field** on rotations (mapping `Safe` <- `SAFE`); the Rotation table (More ▾ › Rotation table) has a Safe column, a Safe filter and a Last reminded column.
- **More ▾ › Settings › People, roles and rules › Rotation reminders**: `reminderLeadDays` (remind from this many days before due, default 30), `reminderMaxImportAgeDays` (hold reminders when an import is older, default 14), `reminderTeamMailbox` (the team's shared mailbox; empty by default, never preset). One *Save settings* button covers both cards.
- **Digest key `rotationReminders`**: mode `team`, `teamMailbox`, `leadDays`, `freshUntil` (latest import date + 14 days, the oldest of all feeding sources), `feedingSources`, `groups` by safe in safe order, and the flat `accounts`.
- **Weekly flow** `power-automate/rotation-reminder-flow.md` (definition `power-automate/definitions/rotation-reminder.json`): every Monday one mail to the team mailbox, grouped by safe, with safe, account, due date and days left or overdue, CyberArk's own `RotationComplianceStatus` shown as is. Without a team mailbox it falls back to the digest's `teamEmails`. From a stale import it sends a warning to the team instead of reminders.
- **Send log**: the flow writes a `reminder_sent` event per mail; it shows in More ▾ › Activity and fills Last reminded. While reminders are on hold, the tool shows a banner on the home screen of admins and Importers.
- **Overview, record and audit report** (R8, the team's view; built 2026-12-11): the tool opens on the **Overview** of every password: days left or overdue, the reminders so far as dots, the last reminder with its recipients, and the next step with its date (the next Monday run, or the first run inside the lead time). Four presets in the top bar (Needs attention, Overdue, Due within 30 days, All); reminder state, platform, safe and responsible person are behind *Filters*. A row opens the **record** in a panel: who is reminded, and everything on record for that due date in order (each reminder, held weeks, the due date passing, the team's notes, the rotation as seen in an export), plus the password before. The **Audit report** lists every due date of a period (this quarter, last quarter, this year), also passwords rotated long ago: first reminder and how many days ahead, number of reminders, rotation date, days early or late, and whether the first reminder went out with the first weekly run. Both lists and each record export as CSV. All of this is derived from the imports and the send log (`core/history.js`); nothing new is stored. A rotation is recognised when a later export shows a later last-rotation date (or, without that column, a later due date). Admins and Importers also see a warning when a rotation export lost a fifth or more of its accounts (at least three) against the import before.
- **Escalation and reminders by hand** (built 2026-12-11, both off until switched on, flows not yet run in the real tenant): once a password is overdue, the line manager of the responsible person gets a mail (level 2; per-person mode and the HR directory), and from 14 days overdue the head of team (level 3). Admins and Importers can send a reminder for one account or several from the tool, choosing the recipients with the people picker. Both are logged like the weekly reminders and show in the record, the overview and the audit report. Rules, flows and the test: `power-automate/rotation-escalation-flow.md`.
- Reminder cadence and stop rule: first reminder at the lead time, then every Monday, also while overdue, until the next import shows a new due date.

An invented sample with the 26 catalogue columns is in `samples/sample-vault-rotations.csv`. The browser test `stage 1 end to end with the sample` imports it with the filter `Team equals Social Media` (an example value; the real one comes from the export), `SAFE starts with SM-`, `Deleted is no / false / empty` and checks the digest.

### Go-live checklist (stage 1)

Real values never go into the repository. Each value is set in the tool or the flow on the work machine. Menu paths as of 2026-12-13: Import, Activity, Settings and the Rotation table are under **More ▾**.

1. **Download scoped, then filter.** The CyberArk download is capped at the export's row limit, so scope it to the social-media team **before** exporting (an unscoped download is incomplete). In the import wizard, step 4 (row filter), keep `Team equals <the team value>` and `Deleted is no / false / empty`. On the real files `Team` and the `SM-` safe prefix select the same rows, and some social-media safes carry a text label instead of a number, so the `Team` condition alone is the safer choice (`Team equals Social Media` in the sample is an example value). Check the preview (rows kept / filtered out) before importing.
2. **Dates**: in the real XLSX download `LASTMODIFIEDDATE` and `RotationTargetDate` are real Excel dates, so no date format applies. Only for a CSV or text export set the format explicitly in the import wizard (**Month first** for US-style dates such as `12/31/2026`; do not rely on *Detect automatically*). Either way, compare a few preview rows against `DaysUntilRotationDue` before the first import.
3. **Rotation interval**: More ▾ › Settings › People, roles and rules › Rules and thresholds › Rotation interval (days) = **180** (`defaultRotationDays`). It is the fallback when `RotationTargetDate` is empty.
4. **Team mailbox**: More ▾ › Settings › People, roles and rules › Rotation reminders › Team mailbox.
5. **Every rotation source feeds the reminders.** Remove other rotation sources (for example old test imports) with *Remove* in the sources table under More ▾ › Import, or keep them fresh: one stale rotation source holds the whole reminder. The hold banner on the Overview names the stale source.
6. **Flow account and flow**: add the account the reminder flow runs under in More ▾ › Settings › Workflows › Flow accounts; without it the send log is ignored. Create the flow with the flow factory (`power-automate/FLOWS-AUS-DER-FABRIK.md`); to insert only this flow: `python power-automate/scripts/prepare_flows.py rotation-reminder`.
7. **Everyone on the new build** before the flow is switched on: every team member reloads the tool with the current `access-approvals.html`, so the digest carries the reminder block.
8. **Who exports weekly, before Monday**: name one person and a weekday; an export older than 14 days holds the reminders.

### Go-live checklist (per person)

Built on branch `reminder-recipients` (2026-12-11). Real values and HR files never go into the repository. Stage 1 (team mailbox) keeps working until step 8.

1. **HR directory, after the data owner's OK.** The HR export was provided for search analytics: confirm with its owner that it may be used for reminders and may sit, including rank, in the team folder. Then `python scripts\make_directory_csv.py <HR parquet> <output.csv>` and import it as *People directory (HR)* (steps in `power-automate/EINRICHTEN.md`). Delete the CSV afterwards.
2. **Recipient list, if there is one.** Import it as *Reminder recipients* (More ▾ › Import › It contains) (columns Account, Safe, Name, Person, E-mail, Role). Groups, if used, are built in More ▾ › Settings › People, roles and rules › Recipient groups.
3. **Choose the rule after the SME meeting** (More ▾ › Settings › People, roles and rules › Rotation reminders › Recipient rule: Off, Last modifier, Owner, Both). The coverage line under More ▾ › Rotation table ("Person found for X of Y accounts…") support the choice.
4. **Set the test address first** (Send all reminders to (test)) to your own address and save, Recipients still *Team mailbox only*. Wait until the Overview shows the test banner ("Reminders go to ‹address› only (test)": the setting is *Confirmed*). **Only then** switch Recipients to *Per person*, so no digest is ever written with Per person and without the test address.
5. **Run the flow manually** once the change is *Confirmed* and the digest is written.
6. **Check**: one mail per person, one mail for the accounts without a recipient, the send log (`kind: test`) in More ▾ › Activity. Every mail carries `[TEST]` and "Would go to: ...".
7. **Clear the test address** and wait for *Confirmed*.
8. **Switch the mode to *Per person*** (if not already) and the flow on, before the first Monday that should go to people.

Open checks:

- Is `USERNAME` unique in the scoped CyberArk download? The tool keys an account by `USERNAME` plus platform; a handle in two safes would merge two accounts (already so in stage 1). Recipient lists stay safe through `sourceRef`.
- Send-As rights on the team mailbox (requested in parallel); until then mails come from the flow owner's mailbox.
- Does *Send an email (V2)* accept an empty CC? First tenant test: watch that step; the person mails carry the team mailbox in CC, the test mails an empty CC.
- Does the import-stamp flow cope with a full directory import (tens of thousands of rows)? Test with the first real import.

### Result of the personnel-number check (2026-12-10)

- **Owner GPN**: about half of the social-media accounts have a `NAME` ending in an 8-digit GPN, and that number always equals the one in `SAFE`. The rest end in `_<letters>` or `-<letters>`: corporate and community accounts with no personal owner.
- **Delegates confirmed**: where both owner and modifier are numeric, they are almost never the same person. The last modifier is someone else, as Michael expected. The modifiers are spread over many people; a few handle several accounts each.
- **AGNES cannot resolve them**: none of the owner or modifier GPNs appears in the AGNES download, with or without leading zeros. The download covers only a small slice of all staff (an entitlement extract, capped at the row limit), so it is **not a people directory**. Good news for later: no GPN in it has more than one e-mail address.
- **Coverage with the current files: zero accounts** reach a person. Stage 1 (shared mailbox) is unaffected.

**What gives us GPN → e-mail**, in order of preference:
1. **Directory lookup in the flow**: the standard *Office 365 Users* connector in Power Automate, if the GPN is stored in a directory attribute (e.g. employee ID). To test with one known GPN; no extra licence.
2. **Scoped AGNES download**: filter `Identity GPN` on the list of owner and modifier GPNs before export, keeping leading zeros.
3. **One-time lookup** of the owner and modifier GPNs in the address book, kept as a mapping table in the tool. Quick, but it goes stale when people change.

Still to confirm with the governance team and CyberArk's team: is the last modifier the intended recipient, or only the person who happened to touch the record last?

## The join that everything depends on: SAFE ↔ community ↔ PWADM

Three ways, in order of preference:

1. **Deterministic from the names.** `SAFE` (`SM-<id>-…`) and `AccessRightName` share the community or the `<id>`. To check on the real files: does every social-media `SAFE` map to exactly one PWADM `AccessRightName`?
2. **The onboarding sheet** (not one of the two downloads) "Social Media – Onboarding details" (community in column L, account in column N). No read access yet. Request it, or ask CyberArk's team for a SAFE → community extract.
3. **A mapping table kept in the tool** (SAFE or account → community), maintained by the team like the existing aliases. Works today, at the cost of manual upkeep for about a hundred accounts.

## Changes to the tool (rough, no plan yet)

1. **Row filter per source** (import mapping): keep rows where a column matches a value or prefix (team, `SAFE`, `Deleted`, `Status`, `PersonaType`, `AccessRightName` contains `PWADM`).
2. **Community on rotation items**: from the mapping or the join; rotation items then know their community.
3. **Recipients per item**: valid Access-record people of the same community (today recipients come from roles).
4. **Digest per community** plus a weekly reminder flow (To = admins, CC = shared mailbox), and a **send log** written back as a result file, so the team sees when who was reminded.
5. **Rotation rule settings**: onboarding technical user(s), onboarding date, interval 180.
6. **Freshness guard**: no reminder from a stale import.

## Open checks before going live

1. SAFE ↔ `AccessRightName`: is there a deterministic join? Otherwise the onboarding sheet, or option 3.
2. Social-media scope in the global export: which `Team`/`SAFE` values exactly. No UNIX, Windows or router rows may enter the reminders.
3. R7: does `LASTMODIFIEDDATE` mean a real successful password change? First load vs. rotation.
4. Recipients: `Status` values, the `9999-12-31` sentinel, several admins per community, missing e-mails, expired entitlements.
5. Freshness: both exports are snapshots. Who exports them, and how often (weekly, before the Monday run)?
6. Types on import: date localisation, time zone, empty cells, leading zeros in IDs, localised booleans (`WAHR`/`FALSCH`). Treat IDs as text.

## Data minimisation

The tool keeps only mapped columns. From AGNES that is e-mail, name, `AccessRightName`, `Status` and validity. GPN, line manager, OU, business hierarchy and owner lists are **not** imported. Real export values never go into this repository; test with invented samples in `samples/`.

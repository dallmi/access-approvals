# Use case 1: Password-rotation reminders for social-media accounts

Status: 2026-12-10. Stage 1 (CyberArk download alone, team mailbox) is implemented in Plan 5 on branch `approval-desk-plan-5`; stage 2 (plus AGNES, per community) is not built and waits for the AGNES join check. Sources: requirements from the e-mail thread with the governance team, and the column catalogue of two real exports, read on the work machine. No values from those exports are stored here.

## In one paragraph

The social-media governance team keeps the shared logins of its corporate social-media accounts (LinkedIn, Instagram, X, TikTok, WeChat and so on) in the privileged-access vault **CyberArk**. Policy: every password is changed every **180 days**. CyberArk's product team delivers storage and a global Power BI report. It has declared reminders and a team-specific view "best effort", with no owner and no date. **This tool fills that gap.** Most accounts were onboarded in one batch in July 2026, so their first 180-day deadline falls in mid-January 2027. The first 30-day reminders fall due in **mid-December 2026**.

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

**Stage 2: plus the AGNES download.**
Adds R2, R4 and R6 (mail to the community's Access Admins, following changes), **if the link between the files is in the data**. First check on the real files, a few minutes in Excel: filter `AccessRightName` in B for the safe id (`SM-<id>`), for the CyberArk group names from `USER`/`APPROVER` in A (`CYBERARK_SM-<id>_…`) and for `PWADM`.
- Found, with one PWADM entitlement per safe → the join is deterministic, and stage 2 needs no manual upkeep.
- Found, but only by community name → a small mapping table SAFE → community in the tool.
- Not found → B cannot tell who administers which account. Stage 2 then needs the onboarding sheet or an extract from CyberArk's team.

Prompt for the agent on the work machine that answers these checks on the real files (counts and patterns only, no personal data): [`work-agent-prompt-excel-checks.md`](work-agent-prompt-excel-checks.md).

## Stage 1 implemented in Plan 5

Stage 1 is built (Plan 5, Tasks 1-5, 2026-12-10). What the tool does with the CyberArk download alone:

- **Row filter per source** (import wizard, step 4). Conditions `equals`, `is not`, `starts with`, `contains`, `is yes / true`, `is no / false / empty`; all must hold. A filter column that is missing or blank in the export blocks the import (nothing slips through unfiltered). The filter is saved with the source and pre-filled on the next import.
- **Safe field** on rotations (mapping `Safe` <- `SAFE`); the Rotations tab has a Safe column, a Safe filter and a Last reminded column.
- **Settings > General > Rotation reminders**: `reminderLeadDays` (remind from this many days before due, default 30), `reminderMaxImportAgeDays` (hold reminders when an import is older, default 14), `reminderTeamMailbox` (the team's shared mailbox; empty by default, never preset). One *Save settings* button covers both cards.
- **Digest key `rotationReminders`**: mode `team`, `teamMailbox`, `leadDays`, `freshUntil` (latest import date + 14 days, the oldest of all feeding sources), `feedingSources`, `groups` by safe in safe order, and the flat `accounts`.
- **Weekly flow** `power-automate/rotation-reminder-flow.md` (definition `power-automate/definitions/rotation-reminder.json`): every Monday one mail to the team mailbox, grouped by safe, with safe, account, due date and days left or overdue, CyberArk's own `RotationComplianceStatus` shown as is. Without a team mailbox it falls back to the digest's `teamEmails`. From a stale import it sends a warning to the team instead of reminders.
- **Send log**: the flow writes a `reminder_sent` event per mail; it shows in Activity and fills Last reminded. The tool shows a banner on the Overview while reminders are on hold.
- Reminder cadence and stop rule: first reminder at the lead time, then every Monday, also while overdue, until the next import shows a new due date.

An invented sample with the 26 catalogue columns is in `samples/sample-vault-rotations.csv`. The browser test `stage 1 end to end with the sample` imports it with the filter `Team equals Social Media` (an example value; the real one comes from the export), `SAFE starts with SM-`, `Deleted is no / false / empty` and checks the digest.

### Go-live checklist (stage 1)

Real values never go into the repository. Each value is set in the tool or the flow on the work machine.

1. **Filter values** for `Team`, `SAFE` and `Deleted`: import wizard, step 4 (row filter). Read the real values from the export on the work machine (`Team equals Social Media` in the sample is an example value), then check the preview (rows kept / filtered out) before committing. No UNIX, Windows or router rows may be kept. A `starts with` or `contains` condition without a value blocks the import.
2. **Date format** of `LASTMODIFIEDDATE` and `RotationTargetDate`: set it explicitly in the import wizard (**Month first** for US-style exports such as `12/31/2026`; do not rely on *Detect automatically*). Before the first import, compare a few preview rows against `DaysUntilRotationDue` in the export: the preview's due date minus today must give the same number of days. Check that the preview reports no unreadable dates.
3. **Rotation interval**: Settings › General › Rules and thresholds › Rotation interval (days) = **180** (`defaultRotationDays`). It is the fallback when `RotationTargetDate` is empty.
4. **Team mailbox**: Settings › General › Rotation reminders › Team mailbox.
5. **Every rotation source feeds the reminders.** Remove other rotation sources (for example old test imports) with *Remove* in the sources table on the Import tab, or keep them fresh: one stale rotation source holds the whole reminder. The hold banner on the Overview names the stale source.
6. **Flow account and flow**: add the account the reminder flow runs under in Settings › Workflows › Flow accounts; without it the send log is ignored. Create the flow with the flow factory (`power-automate/FLOWS-AUS-DER-FABRIK.md`); to insert only this flow: `python power-automate/scripts/prepare_flows.py rotation-reminder`.
7. **Everyone on the new build** before the flow is switched on: every team member reloads the tool with the current `access-approvals.html`, so the digest carries the reminder block.
8. **Who exports weekly, before Monday**: name one person and a weekday; an export older than 14 days holds the reminders.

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

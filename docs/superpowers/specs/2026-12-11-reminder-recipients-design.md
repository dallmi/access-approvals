# Rotation reminders to people — Design

Status: draft 2026-12-11, for approval; builder check done, calls marked *my call*. Extends Plan 5 stage 1 (`docs/superpowers/plans/2026-12-10-approval-desk-plan-5-rotation-reminders.md`) and the use case `docs/use-cases/social-media-password-rotation.md`. Replaces the stage-2 design of Plan 5 (Tasks 6–8, recipients per community from the entitlement export) as the way recipients reach the reminders; a community route can still feed the same list later (see *Approaches*).

## 1. Intent

The weekly rotation-reminder flow exists (Plan 5 stage 1) but mails only the team's shared mailbox. The real goal of use case 1 is that the **people responsible for an account** get the reminder (R2, R4). Who those people are, and where their e-mail addresses come from, is not known yet. The governance SMEs will answer that in a meeting in the week of 14 Dec 2026.

This design builds the per-person reminder **now, independent of that answer**: the tool holds a recipient list (account or safe → people), the flow sends one mail per person, and a test switch sends every mail to one tester first. After the meeting the only open decisions are which rule names the right person (last modifier, owner) and which exceptions go into a list; the mail itself is already built and tested. Michael goes into the meeting with a working per-person mail, a coverage number, and a narrow question ("is the last modifier the right person?") instead of an open one.

Recipients are also shown in the tool and can be picked by hand in a people picker that feels like the Microsoft sharing dialog. The tool has no access to the real company directory (Graph); instead it imports a **people directory from the monthly HR export** (Michael, 2026-12-11), the same export his search-analytics project already consolidates. It holds every employee's personnel number (GPN), name, e-mail, line manager, rank and division. With it the tool can also **work out recipients itself**: the vault records who last changed each password (`LASTMODIFIEDBY`, a GPN) and the account name usually ends in the owner's GPN; the directory turns both into e-mail addresses.

Admins can also build **recipient groups** in the tool (Michael, 2026-12-11: "create our own DLs from the e-mails of the Excel list and reuse them later"): a named set of people that the picker offers like a person. A change to a group applies to every account that uses it. Groups are meant for reminders now and for approval workflows later (Michael, 2026-12-11); the approval use is a separate follow-up project (section 8), but the group model is built for it from the start.

## 2. Goals, non-goals, anti-goals

**Goals**

1. A people directory from the latest monthly HR export enters the tool by import once a month: whole workforce, columns GPN, name, e-mail, line manager GPN and name, rank, division (Michael, 2026-12-11: option (a) including rank).
2. A recipient rule (setting: last modifier, owner, both, or off) derives each account's recipient from the directory; the SMEs only confirm which rule is right. The tool shows the coverage ("person found for N of M accounts").
3. A recipient list per account or safe enters the tool by import (XLSX/CSV), with the existing import wizard, row filter, stamps and audit trail.
4. The weekly flow sends one mail per person with all of that person's due accounts, CC the team mailbox. Accounts without a person go to the team mailbox, as today.
5. A test switch redirects every reminder to one address, marked as a test, so the real CyberArk data can be tested before anyone real gets a mail.
6. The Rotations list shows who gets reminded per account (compact initials, variant A of the mockup); the account panel lets an admin add and remove recipients with a people picker.
7. Admins create and edit recipient groups from people in the directory; the picker offers groups next to people.
8. Stage 1 (team mailbox only) stays the default and can go live on Monday 21 Dec 2026 without this work being finished.

**Non-goals**

- Looking people up live in the company directory (Microsoft Graph, Office 365 Users). The monthly HR import replaces it.
- Escalation mails to line managers. The directory carries the line manager for a later round.
- Owner CC per account, reminder cadences other than weekly.
- Per-account CC editing in the picker (CC comes from the list rows and the team mailbox).
- Groups in approvals (who may decide, who is asked): follow-up project, section 8.
- Creating real mail distribution lists in Exchange. A group lives in the tool only; an existing real DL can be added as a plain address.

**Anti-goals** (a failure even if it works)

- A real person getting a reminder while the test switch is set, or before the team chose per-person mode.
- A reminder silently going nowhere: every due account reaches at least the team mailbox.
- Two places that both silently decide an account's recipients. An account is either *from the list* or *set by hand*, visibly, and only one counts.
- A group change by a non-admin taking effect (groups will carry approval rights in the follow-up project).
- Real names, e-mails or personnel numbers in the repository (public): samples and tests use invented people only. HR files and the generated directory file never enter the repository; the generator script reads and writes paths given at run time.
- HR data used for reminders before its owner agreed (see 7).

## 3. Constraints

- Standard Power Automate connectors only; the flow is created through the flow factory (`power-automate/FLOWS-AUS-DER-FABRIK.md`), one paste for Michael.
- Single-file app, no server; storage is the synced SharePoint folder; every change is an event that replay judges (stamps, admins, Importer role).
- Configuration changes count only when made by an admin (existing rule); imports count only when signed by an Importer (R14).
- UI principles (memory, 2026-12-09): few buttons, each function in one place, approver first. The picker lives in the account panel only; the list column only displays.
- The repository is public: `scripts/check_public_safe.sh` runs in the pre-commit hook.

## 4. Approaches

Considered on 2026-12-11 for "how recipients get into the tool"; the flow side is the same in all three.

| | Approach | Trade-off | |
|---|---|---|---|
| 1 | **Recipient list as an import** (XLSX: Account or Safe, Person, E-mail, To/CC) | Reuses wizard, row filter, stamps, audit trail; any SME answer ends up as this one file; a change needs a re-import (the CyberArk import is weekly anyway) | **Chosen** |
| 2 | Table edited in Settings, like aliases | Quick for a few rows; unworkable for ~100 accounts; new buttons and screens | dropped |
| 3 | Directory lookup in the flow (personnel number → Office 365 Users) | No list upkeep; depends on an unknown (is the number in a directory field?); cannot be built or tested before the meeting | replaced by the HR directory import (5.0) |

On top of 1, Michael chose (2026-12-11) to also **pick recipients in the UI** (option B over display-only), with the rule: a hand-set account is no longer changed by the next import of the list; *Back to list* undoes it. List display: variant A (initials only, name on hover).

Later the same day Michael added the **HR directory** (5.0): the monthly HR export as the tool's people directory, whole workforce including rank, rather than only the people the reminders need (option (b), less data, but the picker would only find that circle). With it, a recipient rule (5.0b) sits between the list and the team mailbox.

## 5. Design

### 5.0 New source kind `directory` (people directory from HR)

A source kind that holds people, not work items: it creates no list and no tab, only the directory. The import wizard offers it as **People directory (HR)**.

| Field | Required | Notes |
|---|---|---|
| `gpn` | yes | Personnel number, text; matched with leading zeros removed (*my call*), shown as delivered |
| `name` | recommended | Display name |
| `email` | yes | Rows without a valid e-mail are skipped and counted in the preview |
| `lineManagerGpn`, `lineManagerName` | no | Kept for a later escalation round; shown in the picker's detail |
| `rank` | no | Shown next to the name in suggestions (tells namesakes apart) |
| `division` | no | Shown next to the name; usable for approval routing later |

- Only the latest admitted import of the directory counts; *stale after* 45 days (pill on the Import tab, *my call*). It does **not** feed the reminder freshness guard.
- One directory source is expected; several are merged, the later import winning per GPN.
- **Generator:** `scripts/make_directory_csv.py <hr parquet> <output.csv>` reads the consolidated HR file of the search project (one month's rows; default the latest `snapshot_year`/`snapshot_month`), keeps exactly the seven columns (`gpn`, `business_name`, `e_mail_address`, `supervisor_gpn`, `supervisor_name`, `corporate_title`, `gcrs_division_desc`), drops rows without e-mail, and writes a CSV the import wizard maps automatically (header names chosen to match the field synonyms). DuckDB if installed, else pandas. Paths are arguments; nothing is written into the repository.
- **Size:** the whole workforce is tens of thousands of rows (an import of roughly 10–20 MB as JSON). The builder checks with a synthetic file of 100,000 rows that the wizard, replay and the picker stay responsive, and that the import-stamp flow copes with the file (it copies the import as the stamp's content, R13). If the stamp flow does not cope, that is raised before changing how directory imports are stamped.

### 5.0b Recipient rule

New rotation field `lastModifiedBy` (mapping, synonyms `lastmodifiedby`, `modified by`); `sourceRef` already exists (mapped to `NAME`). Setting `reminderRule`: `off` (default) | `modifier` | `owner` | `both`.

- **Modifier:** `lastModifiedBy` looked up as a GPN in the directory.
- **Owner:** the trailing run of 6–10 digits at the end of `sourceRef` (after `-` or `_`), looked up in the directory (*my call*; accounts whose name ends in letters have no owner).
- A value that is not found in the directory (technical users such as the onboarding user, people who left) gives nobody at this level.
- The rule is shown per account: "via rule: last modifier" or "owner", with the person's name, rank and division.
- **Coverage:** the Rotations tab header and the digest (`rotationReminders.coverage = { accounts, byHand, byList, byRule, none }`) show how many accounts reach a person and by which level. This number goes to the SME meeting.

### 5.1 New source kind `recipient`

A fourth source kind next to `rotation`, `request`, `access`. *My call:* a separate kind rather than an `access` source with a role column, so recipient rows never appear as "access expiring" in the Access tab and the Access semantics stay clean. The import wizard offers it as **Reminder recipients**.

| Field | Required | Notes |
|---|---|---|
| `sourceRef` | one of the three | The vault's own object name (CyberArk `NAME`, unique per account, often ends in the owner's personnel number); matched against the rotation's `sourceRef` |
| `account` | one of the three | Account name or handle; matched like rotations (aliases, `accountKey`) |
| `safe` | one of the three | Vault safe; the row applies to every account of that safe |
| `platform` | no | Narrows an `account` row; empty matches the account on any platform |
| `person` | no | Display name; empty → the e-mail is shown |
| `email` | yes | Rows without a valid e-mail are skipped and counted in the import preview |
| `role` | no | `To` (default) or `CC` (normalised: `cc`, `copy`, `kopie` → CC; anything else → To) |

Item key: `rcp:<sourceId>:<norm(sourceRef|account|safe)>|<norm(platform)>|<norm(email)>|<role>`. Only the latest admitted import of each recipient source counts (as for every source); several recipient sources are merged. `deriveAccess` gets its own branch for the kind (today an unknown kind falls into the access branch). Recipient sources do **not** feed the freshness guard: the list changes rarely and must not hold reminders. `workflows/access-approvals.json` lists the new kind.

### 5.2 Who gets an account's reminder (`core/reminders.js`)

For each rotation item, the first level that yields a To recipient wins:

1. **Set by hand** (5.3): exactly the hand-set To list. CC rows from the list still apply.
2. **From the list:** rows whose `sourceRef` equals the item's `sourceRef`; if none, rows whose `account` matches the item (and `platform`, if given); if none, rows whose `safe` equals the item's safe. *My call:* the most specific level that has rows wins; levels are not merged.
3. **Rule** (5.0b), when `reminderRule` is not `off`.
4. **Nobody:** the account goes to the team mailbox (`noRecipient`). Also when only CC rows match, when a referenced group no longer exists, or when the To list is empty after expanding groups.

Every e-mail is trimmed and lower-cased for matching; duplicates are removed. The result per item: `to: [{ name, email }]`, `cc: [{ name, email }]`, `via: 'hand' | 'list' | 'rule' | 'none'`, and for `hand` who set it and when.

### 5.3 Set by hand

Two new configuration events, admin only, judged by replay like every other configuration:

- `recipients_set { accountKey, to: [{ name, email } | { group }], label }` — replaces the To list of that account; an entry is a person or a group id (5.4a). An empty `to` is allowed and means "nobody, team mailbox only".
- `recipients_reset { accountKey }` — back to the list.

The override is keyed by `accountKey` (canonical account + platform), so it survives re-imports and new rotation sources. It wins over the list until reset. The tool shows it everywhere as set by hand (✎, name and date).

### 5.4 Directory for the picker

The picker suggests people from the HR directory (5.0), plus the rows of the recipient lists and the tool's people (Settings › People) who have an e-mail, for addresses the directory lacks (e.g. shared mailboxes). One entry per e-mail; the directory's name wins. Each suggestion shows initials, name, e-mail and, from the directory, rank · division; other entries say where they come from ("List: 6 accounts", "Tool person"). Matching: case-insensitive on name, e-mail and GPN, at most 8 suggestions, from the second typed character. A complete e-mail address that matches nobody can be added as typed ("Use ‹address›").

### 5.4a Recipient groups

A group is configuration, admin only, judged by replay like every other configuration:

- `group_upsert { id, name, description?, members: [{ name, email, gpn? }] }` — creates or replaces a group (whole member list per event, like `role_upsert`). Members are e-mails with a display name; they need not be tool people. Ids `^[a-z0-9-]+$`; names unique (case-insensitive) — `execute` refuses a duplicate name.
- `group_remove { id }` — refused while any `recipients_set` override still references the group (message lists the accounts), so no account silently loses its recipients. Refused in replay as well as in `execute`, so two admins working offline cannot get round it.

**Where:** Settings › People, a new card *Recipient groups* below the people: one row per group (name, member initials, member count, *used by N accounts*). *New group* opens a small panel with name, description and the same picker as 5.4 (people only, no nested groups). *My call:* groups are edited only there; the account panel only picks them.

**In the picker** (account panel): groups appear first under a *Groups* heading, with a group icon in the circle, name and member count; selecting one adds a group chip (`👥 Team LinkedIn CH · 4`), hover lists the members.

**Expansion:** at digest time a group in an account's To list expands to its members, then duplicates are removed, so a member reached both directly and via a group gets one mail. Member changes therefore apply to every account at the next digest. The send log records the expanded addresses; the drawer shows the group chip and its members on hover.

**Members who left:** a member whose GPN (or e-mail) is not in the latest directory is flagged on the group card ("2 members not in the HR directory any more"); they stay members until an admin removes them (*my call*: no silent change to a list that may decide approvals later).

**Kept apart from roles (for now):** roles grant rights (Admin, Importer, approver roles); a group only receives mail in this project. The follow-up project decides how a group can hold a role; because group changes are already admin-only configuration, that needs no change to how groups are stored.

**In the import (optional, my call):** a list row whose `email` cell is empty but whose `person` equals a group name (case-insensitive) is read as that group. This lets the Excel list say "Team LinkedIn CH" instead of repeating four addresses. Rows that match neither are skipped as today.

### 5.5 Digest: mode `person`

Setting `reminderRecipients` takes `team` (default, stage 1 unchanged) or `person`. The stage-1 value `community` is dropped (never released). New setting `reminderTestRecipient` (empty by default).

In `person` mode `rotationReminders` carries, besides the stage-1 fields:

- `groups`: **one group per To e-mail**, sorted by e-mail, each `{ to: [email], toName, cc: [team mailbox + the CC rows of its accounts], accounts: [...] }`, accounts by due date; an account with two To people appears in both groups. Then one last group `{ to: teamMailbox, cc: [], noRecipient: true, accounts }` for accounts nobody owns.
- each account in a group also carries `alsoTo` (the other To names), shown in the mail.
- `testRecipient`: the setting, or `null`.

*My call:* one mail per person (not per recipient set), so a person with five due accounts gets one mail, not five; CC the team mailbox on each, as R4 asks. If the SMEs prefer a single team summary instead of CCs, that is a change in the flow only.

### 5.6 Flow

**Sender (my call, 2026-12-11):** as in stage 1, *Send an email (V2)*, i.e. from the mailbox of the account the flow runs under (Michael's for the PoC), with the team mailbox in CC. Replies land in that mailbox. Sending *from* the team mailbox (*Send an email from a shared mailbox (V2)*) needs Send-As rights on it; Michael requests them in parallel, and switching is a later change to the flow only.

**Test switch in every branch:** when `testRecipient` is set, every mail of the run (team, person, no-recipient, held) goes only to that address, CC empty, subject prefixed `[TEST] `, body starts with "Would go to: ‹to› · cc ‹cc›", send-log `kind: 'test'`. The flow is therefore created in the tenant once, after slice A (5.10).

`Team_mode` *No* branch (today empty) becomes the person branch: *Apply to each* over `R?['groups']`, concurrency 1:

1. Select accounts with days left recomputed (block A of stage 1); filter `Days left ≤ leadDays`.
2. If none due: skip.
3. If `testRecipient` is set: the test rule above.
4. Else if `noRecipient`: To = team mailbox, subject "Password rotations due, no person found: N account(s)"; `kind: 'no-recipient'`.
5. Else: To = the person, CC = the group's `cc`, subject "Password rotation due: N account(s)"; body greets by name, table with account, platform, safe, due, days left, "also reminded"; `kind: 'person'`.
6. Each mail writes one `reminder_sent` event (as stage 1: `group` = the To e-mail, `to`, `cc`, `itemKeys`).

The held branch (stale import) is unchanged: it warns the team mailbox only, also in person mode, and honours the test switch. The team branch changes only by the test switch.

### 5.7 UI

- **Import wizard:** kinds *People directory (HR)* and *Reminder recipients* with the fields above; preview counts skipped rows (no e-mail).
- **Settings › General › Rotation reminders:** also *Recipient rule* (Off / Last modifier / Owner / Both).
- **Rotations list:** new column *Reminder to* (variant A): stacked initials circles (grey, design system), hover shows name and e-mail, `+N` beyond three, ✎ after hand-set accounts, a dashed `TM` circle for team mailbox only. Visible in both modes; in team mode it shows what person mode *would* do, with a muted note in the column header tooltip.
- **Account panel (drawer):** section *Reminder to* with the chips and, for admins, the picker (type, suggestions, Enter/click adds, × or Backspace removes). Saving is immediate per change (one `recipients_set` event); a toast confirms. Source line: "from list ‹name›, imported ‹date›" or "✎ set by hand by ‹name›, ‹date›" with *Back to list*. Below: *Copy (CC)* read-only (team mailbox + list CC), and *Last reminded* from the send log. Non-admins see the chips without the input.
- **Settings › People › Recipient groups:** see 5.4a.
- **Settings › General › Rotation reminders:** *Recipients* = Team mailbox only / Per person; *Send all reminders to (test)* = an e-mail field. When the test field is set, the Overview shows a banner "Reminders go to ‹address› only (test)".
- **Activity / Last reminded:** `kind: 'test'` mails show as "Test mail to ‹address›" and do not set *Last reminded* (`lastReminded` skips them in replay).

### 5.8 Samples, tests, docs

- `samples/sample-directory.csv`: invented people whose GPNs match the `LASTMODIFIEDBY` and `NAME` values of `samples/sample-vault-rotations.csv` (the sample's modifier values become numeric where needed), including one technical user that matches nobody and one person with a line manager.
- `samples/sample-reminder-recipients.csv`: invented people matching `samples/sample-vault-rotations.csv` (account rows, a safe row, a CC row, one row without e-mail).
- Core tests for 5.1–5.5 including groups (expansion, de-duplication, refused removal, admin-only); flow-definition tests for the person branch and the test switch; browser test: import both samples, set one account by hand, check digest and drawer.
- `power-automate/rotation-reminder-flow.md` extended; `docs/data-model.md` (kind, events, settings, digest); use-case doc: stage 2 now means this design.
- `power-automate/EINRICHTEN.md` (German): dates corrected (first due account ~20 Dec, first real mail Mon 21 Dec 2026), and a new section *Test der Erinnerungen* (below).

### 5.9 Order of work on the work machine

1. **Setup** (`EINRICHTEN.md` steps 1–5, open): versioning, `_bootstrap.json`, protect `stamps/`, stamp flows on, connect folder. Independent of this build; can start now.
2. **Stage 1 test**: import the scoped CyberArk download, team mailbox set, test switch set to Michael (if slice A is not there yet: team mailbox set to Michael's own address instead), create the rotation flow from the factory, *Test › Manually*; check mail and send log. Switch the test address off and the flow on before Mon 21 Dec.
3. **Per-person test** (after this build): import a recipient sheet of 2–3 rows, all with Michael's address, mode *Per person*, test switch on; run the flow manually; check one mail per person, the no-recipient mail and the send log.
4. **After the SME meeting:** fill the real recipient list, switch the test address off, switch mode to *Per person*.

### 5.10 Delivery order

Four slices, each releasable on its own, in the order A, D, B, C:

- **A — the mail:** kind `recipient` with matching (5.1, 5.2), `recipients_set`/`recipients_reset` in core (no UI yet), `person` digest (5.5), flow person branch and test switch in every branch (5.6), settings fields, sample, tests. Target: before the SME meeting.
- **D — HR directory and rule:** kind `directory`, generator script, `lastModifiedBy`, `reminderRule`, coverage (5.0, 5.0b). Target: before the SME meeting too, so the coverage number can be shown; if time is short, A goes first.
- **B — seeing and picking:** *Reminder to* column, account panel with picker and directory (5.4, 5.7), hold/test banner.
- **C — groups:** 5.4a, group chips in the picker, group names in the import.

## 6. What is left to the builder

- Exact copy of mail texts and UI strings beyond the ones above, in the tone of the existing ones.
- Placement of the new column and settings within the existing layouts; reuse existing classes (`pill`, `chip`-like styles added once in `shell.html`).
- Keyboard details of the picker (arrow keys through suggestions).

## 7. Open after the SME meeting (not blocking this build)

- **Is `USERNAME` unique in the scoped CyberArk download?** (Michael, Excel, before go-live.) The tool keys an account by `USERNAME` + platform; a handle in two safes would merge two accounts, already in stage 1. Recipient lists are safe either way through `sourceRef`.
- Send-As rights on the team mailbox (requested in parallel, 5.6).
- **HR data for this purpose:** the HR export was provided for search analytics. Before the first real directory import Michael confirms with its owner that it may be used for reminders and approvals, and that it may sit, including rank, in the team folder. The build and the test with invented data do not wait for this.
- Which rule the SMEs want (last modifier, owner, both); the coverage number from slice D supports that decision.

- Where account → person comes from (fills the list; approach 3 if it is the directory).
- Is the last modifier the intended recipient, or the community's Access Admins, or both?
- CC the team mailbox on every mail, or one summary to the team?

## 8. Follow-up project: groups in approval workflows

Agreed 2026-12-11 as a separate project, after the reminders run (goal: 21 Dec 2026 for stage 1, per-person after the SME meeting). To be brainstormed then, not designed here. Questions it has to answer: may a group hold a role (all members may decide), or only receive the approval request (who is asked, not who may decide)? How do separation of duty (`distinctApprovers`, `noSelfDecision`) and the verified sign-in work when a decider is reached via a group? Does a member change apply to items in flight? The HR directory's division and line manager may also serve approval routing then. This design only guarantees the prerequisites: groups are admin-only configuration with an audit trail, and members are e-mails that match tool people the same way sign-ins do.

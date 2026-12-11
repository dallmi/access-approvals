# Rotation Reminders to People — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The weekly rotation reminder reaches the person responsible for each account. Recipients come from a hand-set choice, an imported recipient list, or a rule over a monthly HR directory, and otherwise the team mailbox. A test switch keeps real people out while testing. People can be picked in the tool and grouped.

**Architecture:**
- **Core (`core/`, pure):**
  - two new source kinds: `recipient` (list rows) and `directory` (people from HR);
  - `directory.js` turns the directory rows into a GPN map;
  - `recipients.js` resolves each rotation item's To/CC (hand → list → rule → none) and expands groups;
  - `reminders.js` gets mode `person` (one group per To e-mail), the test switch and coverage;
  - replay gets four config events: `recipients_set`, `recipients_reset`, `group_upsert`, `group_remove`.
- **The tool resolves every address, including the test redirect.** The digest carries per mail the final `to`, `cc`, `kind`, `subjectPrefix` and `wouldGoTo`, so the flow stays a dumb sender and the logic is tested in `node --test`.
- **Flow:** the empty `Team_mode` *No* branch becomes an *Apply to each* over the person groups. Team and held branches read `R.team` for their recipients and the test switch.
- **UI:** a *Reminder to* column, a people picker in the account panel, a *Recipient groups* card, and new settings.

**Tech Stack:** plain JavaScript ES modules (core), single-file UI bundled by `scripts/build_app.py`, `node --test` (core), Playwright (UI), Python stdlib for the flow generator, Python + DuckDB or pandas for the directory generator.

**Spec:** [`../specs/2026-12-11-reminder-recipients-design.md`](../specs/2026-12-11-reminder-recipients-design.md) (approved 2026-12-11). Plan 5 ([`2026-12-10-approval-desk-plan-5-rotation-reminders.md`](2026-12-10-approval-desk-plan-5-rotation-reminders.md)) built stage 1; its Tasks 6–8 are replaced by this plan.

**Start from:** branch `reminder-recipients` (design commit f956361, on top of `main` 5cfeb2d).

**Slices and order:** A = Tasks 1–4 (the mail), D = Tasks 5–6 (HR directory, rule), B = Task 7 (column, picker), C = Task 8 (groups), then Task 9 (docs, end to end). Each slice ends releasable. A goes first, ideally before the SME meeting in the week of 14 Dec 2026.

## Global Constraints

- **Precedence per account, first that yields a To recipient wins:** set by hand → recipient list → rule (when `reminderRule` ≠ `off`) → team mailbox (`noRecipient`). The levels never merge.
- **List level order:** rows matching `sourceRef`, else rows matching `account` (+ `platform` if the row has one), else rows matching `safe`. Only the most specific level with rows counts.
- **A CC-only match, a missing group, or a To list that is empty after group expansion count as nobody.**
- **E-mails:** trimmed and lower-cased for matching and de-duplication; the display name is kept as given.
- **GPN matching:** `gpnKey` = trimmed, digits only, leading zeros removed; anything else (e.g. `PACLI…`, `svc-onboard`) is not a GPN and matches nobody.
- **Owner GPN:** trailing digits after `-` or `_` at the end of `sourceRef`: `/[-_](\d{6,10})$/`.
- **One mail per person:** person-mode groups are keyed by To e-mail, sorted by e-mail; the no-recipient group comes last; CC = team mailbox + the CC rows of the group's accounts.
- **Test switch (`reminderTestRecipient`), fail closed:** any non-empty value makes `test: true`. Then every mail (team, person, no-recipient, held) goes to that value only, CC empty, subject prefixed `[TEST] `, body starts "Would go to: ‹to› · cc ‹cc›", send-log `kind: 'test'`. A `test` reminder never sets `lastReminded`.
- **Mails come from the flow owner's mailbox** (*Send an email (V2)*), as in stage 1.
- **Settings and defaults** (in `DEFAULT_SETTINGS`): `reminderRecipients: 'team'` (`'team' | 'person'`), `reminderTestRecipient: ''`, `reminderRule: 'off'` (`'off' | 'modifier' | 'owner' | 'both'`). The team mailbox stays a setting and is never preset.
- **Stale after:** a new directory source gets `staleAfterDays: 45` and a new recipient source `staleAfterDays: 365`. Neither feeds the reminder freshness guard (`feedingSources` stays rotation sources only).
- **Config events** are admin-only and listed in both `CONFIG_TYPES` (replay) and `CONFIG_COMMANDS` (execute). `group_remove` of a group used by a `recipients_set` override is refused in execute (`group is used by: ‹labels›`) and marked `invalid` / `group-in-use` in replay.
- **The digest keeps every field it has today.** Team mode (`reminderRecipients: 'team'`) behaves exactly as in stage 1, apart from the test switch.
- **Directory data:** exactly seven fields are imported (`gpn`, `name`, `email`, `lineManagerGpn`, `lineManagerName`, `rank`, `division`). Michael decided this on 2026-12-11; it supersedes Plan 5's "never person IDs, line manager". The digest carries no directory data, only resolved names and e-mails of recipients.
- **Public repository:** invented people, `example.com`, invented GPNs only. HR files and generated directory CSVs never enter the repo; the generator takes its paths as arguments. No brand name. `scripts/check_public_safe.sh` runs in the pre-commit hook.
- **Bundling:** core modules share one scope after bundling. Every new top-level name must be unique across `core/*.js`. Add `directory` and `recipients` to `CORE_ORDER` between `metrics` and `reminders`.
- **Generated files are rebuilt, never edited by hand:** `python3 scripts/build_app.py`, `python3 scripts/build_flow_definitions.py`, `python3 scripts/build_installer.py`. The pre-commit hook refuses outdated builds.
- **UI:** existing classes (`.card`, `.pill`, tables, `.btn`), grey initials circles (`--surface` background, `--grey-1` border), no new colours. The picker lives only in the account panel; groups are edited only in Settings › People.

## Review Focus

1. **A typo in the test address** (e.g. `michael@`): no real person may get a mail. The digest still says `test: true` and sends only to the typed value; the flow run fails rather than falling back. Task 3 test `reminders: a malformed test address still keeps real people out`.
2. **The same person reached for several accounts and by several routes** (two list rows, a rule, later a group): exactly one mail listing all their due accounts. Task 3 test `reminders: one mail per person across accounts`; Task 8 test `groups: a member reached directly and via a group gets one entry`.
3. **E-mails differing only in case or spaces** (`ANNA.Keller@example.com ` vs `anna.keller@example.com`): one recipient, one picker entry. Task 2 test `recipients: e-mails match regardless of case and spaces`.
4. **GPNs with leading zeros or as Excel numbers** (`00123456`, `123456`, `123456.0`) and technical modifiers (`PACLI_x`, `svc-onboard`): numbers match each other; technical users reach nobody and the account goes to the team mailbox. Task 5 test `directory: gpnKey`; Task 6 test `rule: a technical modifier reaches nobody`.
5. **A re-import of the recipient list that drops or changes rows**: hand-set accounts stay as set; list-based accounts follow the new import; an account hand-set to nobody goes to the team mailbox. Task 2 tests `recipients: hand-set survives a new list import` and `recipients: hand-set to nobody goes to the team`.

---

## Slice A — the mail

### Task 1: Source kind `recipient` (core, import wizard, sample)

**Files:**
- Modify: `core/access.js` (`itemKey`, `deriveAccess`); `app/src/01-util.js` (`KINDS`, `REQUIRED`); `app/src/05-ui.js` (wizard kind description, `staleAfterDays` default for new sources, `KINDS[...]` lookups); `workflows/access-approvals.json` (`kinds` + `"recipient"`, `"directory"`)
- Create: `samples/sample-reminder-recipients.csv`
- Test: `tests/core/recipients.test.mjs` (new), `tests/app.test.js`

**Interfaces:**
- Produces: `itemKey` for kind `recipient` = `` `rcp:${src.id}:${norm(r.sourceRef || r.account || r.safe)}|${norm(r.platform)}|${normEmail(r.email)}|${roleOf(r.role)}` ``.
- Produces: `normEmail(s) → string` (trim + lower-case; exported from `core/util.js`) and `roleOf(raw) → 'To' | 'CC'` (`cc`, `copy`, `kopie`, case-insensitive → `CC`, else `To`; in `core/util.js`).
- Produces: `deriveAccess(...).recipients: [{ key, sourceId, importedAt, sourceRef, account, accountKey, platform, safe, person, email, role }]`. Only the latest import per source; rows without a valid e-mail (`/^[^@\s]+@[^@\s]+\.[^@\s]+$/`) are dropped. Recipient rows do not enter `byKey`, `rotations`, `requests` or `access`. `accountKey` is `accountKey(c, r.account, r.platform)` when `account` is set, else `''`.
- Produces: UI `KINDS.recipient = { label: 'Reminder recipients', single: 'Recipient', fields: [sourceRef 'Vault object name' ['name', 'objectname', 'sourceref'], account 'Account' ['account', 'username', 'handle'], safe 'Safe' ['safe'], platform 'Platform' ['platform', 'address', 'network'], person 'Person' ['person', 'name', 'fullname'], email 'E-mail' ['email', 'mail', 'emailaddress'], role 'To or CC' ['role', 'type', 'tocc']] }`; `REQUIRED.recipient = [['sourceRef', 'account', 'safe'], ['email']]`. Wizard description: "who gets the rotation reminder for which account".
- Produces: `samples/sample-reminder-recipients.csv` with the columns `Account,Safe,Name,Person,E-mail,Role`, matching `samples/sample-vault-rotations.csv`: two account rows for two different people, one account with two To people, one safe row, one CC row, one row without an e-mail. Invented people at `example.com`.

- [ ] **Step 1: Write the failing tests** in `tests/core/recipients.test.mjs`, with a world helper like `tests/core/reminders.test.mjs` plus a recipient source `list` (kind `recipient`):
  - `recipients: rows of the latest import only`: two imports; only the second import's rows are in `view.recipients`.
  - `recipients: rows without a valid e-mail are dropped`: `{ account: 'a', email: 'nobody' }` is absent.
  - `recipients: role normalised`: `'cc'`, `'Copy'`, `'Kopie'` → `CC`; `''`, `'to'`, `'x'` → `To`.
  - `recipients: not an item`: `view.byKey` has no `rcp:` key; `view.rotations`/`access` lengths are unchanged.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: the four new tests FAIL.
- [ ] **Step 3: Implement** `normEmail` and `roleOf` in `core/util.js`, the `recipient` branch in `itemKey` and `deriveAccess`, the UI `KINDS`/`REQUIRED` entry and the wizard text, and `staleAfterDays: 365` for a new recipient source in the wizard's `next` object. Add the kinds to `workflows/access-approvals.json`.
- [ ] **Step 4: Add the browser test** `recipient list import` to `tests/app.test.js`: in demo mode, import `samples/sample-reminder-recipients.csv` as kind *Reminder recipients*. Assert the auto-mapping picks `E-mail` for `email`, the preview reports 1 row skipped, and the source appears on the Import tab.
- [ ] **Step 5: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app`. Expected: PASS.
- [ ] **Step 6: Commit** "Source kind recipient: reminder recipient lists by import".

### Task 2: Resolving recipients; `recipients_set` / `recipients_reset`

**Files:**
- Create: `core/recipients.js`
- Modify: `core/replay.js` (`CONFIG_TYPES`, state `recipientOverrides`, cases); `core/execute.js` (`CONFIG_COMMANDS`); `scripts/build_app.py` (`CORE_ORDER`); `app/src/05-ui.js` (`describeEvent` texts); `docs/data-model.md` (kind `recipient`, the two events)
- Test: `tests/core/recipients.test.mjs`

**Interfaces:**
- Consumes: `view.recipients` (Task 1), `normEmail`.
- Produces: replay state `c.recipientOverrides: { [accountKey]: { to: [{ name, email } | { group }], label, by, at, eventId } }`. `recipients_set { accountKey, to, label }` replaces the entry; `recipients_reset { accountKey }` deletes it. E-mails are stored normalised.
- Produces: execute validation: `recipients_set` needs `accountKey` and `to` as an array whose entries each have a valid `email` or a non-empty `group` (`'each recipient needs an e-mail address or a group'`); `recipients_reset` needs `accountKey`.
- Produces: `listRecipientsFor(v, item) → { to: [{ name, email }], cc: [{ name, email }] }` (the list level only, Global Constraints order).
- Produces: `resolveRecipients(c, v, item) → { to: [{ name, email }], cc: [{ name, email }], via: 'hand' | 'list' | 'rule' | 'none', setBy?: string, setAt?: string, rule?: 'modifier' | 'owner' }`. In this task the rule level is a stub that yields nothing (Task 6 fills it), and `{ group }` entries yield nothing (Task 8 fills them). To and CC are each de-duplicated by e-mail, keeping the first name. CC rows from the list apply at every level except `none`.
- Produces: `describeEvent` texts: "set the reminder recipients of ‹label›: ‹names›" / "reset the reminder recipients of ‹label› to the list".

- [ ] **Step 1: Write the failing tests:**
  - `recipients: account rows beat safe rows`: an account row (To b) and a safe row (To c) for the same account → `to` = [b], `via: 'list'`.
  - `recipients: sourceRef rows beat account rows`.
  - `recipients: a platform narrows an account row`: a row with `platform: 'x.com'` does not match the same handle on `instagram.com`; a row without a platform matches both.
  - `recipients: e-mails match regardless of case and spaces`: rows `ANNA.Keller@example.com ` and `anna.keller@example.com` → one `to` entry.
  - `recipients: CC-only match counts as nobody`: `via: 'none'`, `to: []`.
  - `recipients: hand-set wins and keeps list CC`: override To d plus a list CC row e → `to` [d], `cc` [e], `via: 'hand'`, `setBy` = the admin's name.
  - `recipients: hand-set survives a new list import`: a second list import without the account's row leaves the hand-set `to` unchanged.
  - `recipients: hand-set to nobody goes to the team`: override `to: []` → `via: 'hand'`, `to: []`.
  - `recipients: reset returns to the list`.
  - `recipients: only admins set recipients`: an event signed by a non-admin is invalid (`not-admin`); execute refuses a non-admin actor.
  - `recipients: execute validates entries`: `to: [{ email: 'x' }]` → the error text above.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** `core/recipients.js`, the replay and execute parts, `CORE_ORDER`, `describeEvent`, and the data-model sections.
- [ ] **Step 4: Run** `python3 scripts/build_app.py && cd tests && npm run test:core`. Expected: PASS.
- [ ] **Step 5: Commit** "Recipients per account: hand-set, list, team mailbox".

### Task 3: Digest mode `person`, test switch, settings

**Files:**
- Modify: `core/reminders.js`; `core/util.js` (`DEFAULT_SETTINGS`); `core/replay.js` (`reminder_sent`: no `lastReminded` for `kind: 'test'`); `app/src/05-ui.js` (Settings › Rotation reminders: *Recipients* select, *Send all reminders to (test)* field with e-mail check on save, Overview banner "Reminders go to ‹address› only (test)", `describeEvent` for `kind: 'test'`, `'person'`, `'no-recipient'`); `docs/data-model.md` (digest)
- Test: `tests/core/recipients.test.mjs`, `tests/core/reminders.test.mjs`

**Interfaces:**
- Consumes: `resolveRecipients` (Task 2).
- Produces, new fields of `rotationReminders` (both modes):
  - `test: boolean`, `testRecipient: string | null`;
  - `team: { to: string[], cc: [], subjectPrefix: '' | '[TEST] ', wouldGoTo: string }`, which the team and held branches use. Without the test switch, `to` = the team mailbox list, else the digest's `teamEmails`. With it, `to` = [testRecipient] and `wouldGoTo` = the real `to` joined with `, `.
  - `coverage: { accounts, byHand, byList, byRule, none }` over dated rotation items.
  - each entry of `accounts` gains `to: string[]` (names, else e-mails) and `via`.
- Produces, in mode `person`, `groups` replaced by `[{ key, toName, to: string[], cc: string[], kind: 'person' | 'no-recipient' | 'test', noRecipient: boolean, subjectPrefix, wouldGoTo, accounts: [account + { alsoTo: string[] }] }]`:
  - one group per resolved To e-mail (`key` = that e-mail), sorted by `key`;
  - then one group `key: '__none__'`, `noRecipient: true`, `to` = the team recipients, `cc: []`, for accounts with `via: 'none'` (or hand-set to nobody);
  - `cc` = team mailbox + the CC rows of the group's accounts, de-duplicated, without the To address;
  - in test: `to` = [testRecipient], `cc: []`, `kind: 'test'`, `subjectPrefix: '[TEST] '`, `wouldGoTo` = "‹real to› · cc ‹real cc›".
  - Accounts are sorted by due date, as in stage 1. `alsoTo` = the account's other To names.
  - Mode `team`: `groups` stays as in stage 1.
- Produces: `DEFAULT_SETTINGS` gains `reminderTestRecipient: ''` and `reminderRule: 'off'`; `reminderRecipients` takes `'team' | 'person'`.

- [ ] **Step 1: Write the failing tests:**
  - `reminders: one mail per person across accounts`: person b is To on two accounts and c on one → groups `[b (2 accounts), c (1)]`, then `__none__`.
  - `reminders: an account with two people is in both groups, with alsoTo`.
  - `reminders: unassigned accounts go to the team group`: `noRecipient: true`, `to` = team mailbox.
  - `reminders: list CC joins the team mailbox in cc`, and the To address itself is never in `cc`.
  - `reminders: test switch redirects every group`: every group has `to` = [test], `cc` = [], `kind` = `'test'`, `subjectPrefix` = `'[TEST] '`; `wouldGoTo` contains the real addresses; `team.to` = [test].
  - `reminders: a malformed test address still keeps real people out`: `reminderTestRecipient: 'michael@'` → `test: true`, and no group's `to` contains a real address.
  - `reminders: team mode unchanged`: with `reminderRecipients: 'team'`, `groups` equals the stage-1 shape (by safe), and `team.to` = team mailbox.
  - `reminders: coverage counts the levels`: 1 hand, 2 list, 0 rule, 1 none.
  - `send log: a test mail does not set lastReminded` (in `reminders.test.mjs`): a `reminder_sent` with `kind: 'test'` from the flow account is valid, appears in `c.reminders`, and `c.lastReminded` has no key from it.
  - The existing `digest keeps its fields` test stays green.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the digest parts, the settings defaults, the replay change and the UI settings, banner and texts. The *Recipients* select reads "Team mailbox only" / "Per person (team mailbox in CC)". The test field hint reads "While set, every reminder goes only to this address, marked [TEST]."
- [ ] **Step 4: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app`. Expected: PASS.
- [ ] **Step 5: Commit** "Reminders per person in the digest; test switch; coverage".

### Task 4: Flow — person branch, test switch in every branch, docs

**Files:**
- Modify: `scripts/build_flow_definitions.py` (`rotation_reminder()`); `power-automate/rotation-reminder-flow.md`; `power-automate/EINRICHTEN.md` (German)
- Regenerate: `power-automate/definitions/rotation-reminder.json`
- Test: `tests/test_flow_definitions.py`

**Interfaces:**
- Consumes: the digest fields of Task 3.
- Produces, flow changes:
  - **`Recipients`:** `@if(empty(R?['team']?['to']), <the stage-1 expression>, R?['team']?['to'])`, so an older digest still works.
  - **Held and team mails:** the subject starts with `@{R?['team']?['subjectPrefix']}`. The body starts with `@{if(empty(R?['team']?['wouldGoTo']), '', concat('<p><b>Test.</b> Would go to: ', R?['team']?['wouldGoTo'], '</p>'))}`. Send-log `kind`: `@{if(R?['test'], 'test', 'held')}` and `@{if(R?['test'], 'test', 'team')}`.
  - **`Team_mode` *No* branch:** `Groups`, an *Apply to each* (`Foreach`) over `@coalesce(R?['groups'], json('[]'))` with `runtimeConfiguration.concurrency.repetitions = 1`. Inside:
    - `Group_all` (Select): the stage-1 columns from `items('Groups')?['accounts']`, plus `Also reminded` = `join(item()?['alsoTo'], ', ')`;
    - `Group_due` (Query): `Days left` ≤ `leadDays`;
    - `Group_anything_due`, holding `Group_table`, `Group_keys` and `Send_group_mail`:
      - To `join(items('Groups')?['to'], ';')`, CC `join(items('Groups')?['cc'], ';')`;
      - Subject `@{items('Groups')?['subjectPrefix']}@{if(items('Groups')?['noRecipient'], 'Password rotations due, no person found: ', 'Password rotation due: ')}@{length(body('Group_due'))} account(s)`;
      - Body: greeting `Hello @{items('Groups')?['toName']},` unless `noRecipient`, the test paragraph from `wouldGoTo`, one sentence ("These passwords of social-media accounts you look after are due within ‹leadDays› days or overdue. Please change them in the vault. This reminder repeats every Monday until each password is rotated."), the table, "Data as of …";
    - then `Group_result` + `Create_Group_file`: the event with `kind` = `items('Groups')?['kind']`, `group` = `items('Groups')?['key']`, `to`/`cc` as sent, `itemKeys` = `body('Group_keys')`.
- Produces: `rotation-reminder-flow.md` gets a section *Per person* (build table for the branch above) and *Test switch*. In `EINRICHTEN.md` (German), the dates are corrected: first account due ~20.12.2026, first real mail Montag 21.12.2026. A new section *Test der Erinnerungen* has numbered steps with German UI labels: set test address → *Testen* › *Manuell* → check mail and `events/` → delete the test address.

- [ ] **Step 1: Write the failing tests** in `tests/test_flow_definitions.py`:
  - the `Foreach` exists in the `Team_mode` *No* branch with concurrency 1;
  - its mail action's To/CC/Subject reference `items('Groups')` as above;
  - every `reminder_sent` compose in the flow takes its `kind` from `R?['test']` or from `items('Groups')?['kind']`, and none is a fixed `'team'`/`'held'` string any more;
  - `Recipients` falls back to the stage-1 expression.
- [ ] **Step 2: Run** `python3 tests/test_flow_definitions.py`. Expected: FAIL.
- [ ] **Step 3: Implement** in `rotation_reminder()`, regenerate with `python3 scripts/build_flow_definitions.py`, and update both docs.
- [ ] **Step 4: Run** `python3 tests/test_flow_definitions.py && python3 scripts/build_flow_definitions.py --check && cd tests && npm run test:flow`. Expected: PASS.
- [ ] **Step 5: Commit** "Rotation flow: one mail per person, test switch in every branch".

## Slice D — HR directory and rule

### Task 5: Source kind `directory`, generator script, `lastModifiedBy`

**Files:**
- Create: `core/directory.js`; `scripts/make_directory_csv.py`; `samples/sample-directory.csv`
- Modify: `core/access.js` (`itemKey`, `deriveAccess`); `app/src/01-util.js` (`KINDS.directory`, `REQUIRED.directory`, rotation field `lastModifiedBy`); `app/src/05-ui.js` (wizard text, `staleAfterDays: 45` for a new directory source); `samples/sample-vault-rotations.csv` (numeric `LASTMODIFIEDBY` for the personal rows, keeping `svc-onboard`); `scripts/build_app.py` (`CORE_ORDER`); `power-automate/EINRICHTEN.md` (German section *Personenverzeichnis aus HR importieren*: run the script, import, monthly); `docs/data-model.md`
- Test: `tests/core/directory.test.mjs` (new), `tests/test_make_directory.py` (new), `tests/app.test.js`

**Interfaces:**
- Produces: `gpnKey(v) → string`: `String(v ?? '').trim()`, remove a trailing `.0`, then `''` unless it is all digits, then strip leading zeros.
- Produces: `deriveAccess(...).people: [{ gpn, gpnKey, name, email, lineManagerGpn, lineManagerName, rank, division, sourceId, importedAt }]` from the latest import of each directory source. Rows without a GPN key or a valid e-mail are dropped. Not in `byKey`. `itemKey` = `` `dir:${src.id}:${gpnKey(r.gpn)}` `` (used for import diffs only).
- Produces: `directoryOf(v) → Map<gpnKey, person>`, memoised per view (`WeakMap`). Of several sources, the later `importedAt` wins per GPN.
- Produces: UI `KINDS.directory = { label: 'People directory (HR)', single: 'Person', fields: [gpn 'Personnel number' ['gpn', 'personnelnumber', 'employeeid'], name 'Name' ['name', 'businessname', 'fullname'], email 'E-mail' ['email', 'emailaddress', 'mail'], lineManagerGpn 'Line manager number' ['linemanagergpn', 'supervisorgpn'], lineManagerName 'Line manager' ['linemanagername', 'supervisorname'], rank 'Rank' ['rank', 'corporatetitle'], division 'Division' ['division', 'divisiondesc']] }`; `REQUIRED.directory = [['gpn'], ['email']]`. Rotation field `['lastModifiedBy', 'Last modified by', 'text', ['lastmodifiedby', 'modifiedby']]`.
- Produces: `scripts/make_directory_csv.py <hr.parquet> <out.csv> [--month YYYY-MM]`. It reads the HR parquet: DuckDB if importable, else pandas with pyarrow. It takes the rows of the latest `snapshot_year`/`snapshot_month`, or of `--month`. It writes the header `GPN,Name,E-mail,Line manager GPN,Line manager,Rank,Division` from `gpn, business_name, e_mail_address, supervisor_gpn, supervisor_name, corporate_title, gcrs_division_desc`, with GPNs as text (leading zeros kept) and rows without an e-mail dropped. It prints `‹n› people, month ‹YYYY-MM›, ‹m› without e-mail skipped`. It refuses an output path inside the repository (`refusing to write into the repository`).

- [ ] **Step 1: Write the failing tests:**
  - `directory: gpnKey`: `'00123456'`, `'123456'`, `'123456.0'`, `' 123456 '` → `'123456'`; `'PACLI_x'`, `'svc-onboard'`, `''`, `null` → `''`.
  - `directory: later import wins per GPN`.
  - `directory: rows without e-mail or GPN are dropped`.
  - `directory: not an item`: no `dir:` key in `byKey`.
  - `tests/test_make_directory.py`: build a small parquet in a temp dir (two months, a leading-zero GPN, one row without e-mail). Run the script and check: header, rows only of the latest month, the leading zero kept, the skipped count printed, `--month` picks the older month, and an output path inside the repo is refused. Skip with a message when neither duckdb nor pandas+pyarrow is installed.
  - Browser test `directory: 100,000 rows stay usable`: generate a synthetic CSV of 100,000 invented people into `tests/output/` and import it as *People directory (HR)*. The import completes within 30 s, and the Rotations tab renders within 3 s after it.
- [ ] **Step 2: Run** `cd tests && npm run test:core`, `python3 tests/test_make_directory.py`. Expected: FAIL.
- [ ] **Step 3: Implement** the core, UI and script parts, the sample (invented GPNs matching the sample's numeric `LASTMODIFIEDBY` and `NAME` endings, one person with a line manager), and the docs.
- [ ] **Step 4: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app && cd .. && python3 tests/test_make_directory.py`. Expected: PASS. If the 100,000-row test fails, stop and report the timings; do not weaken the thresholds.
- [ ] **Step 5: Commit** "People directory from the monthly HR export; generator script".

### Task 6: Recipient rule and coverage

**Files:**
- Modify: `core/recipients.js` (rule level); `app/src/05-ui.js` (Settings: *Recipient rule* select; Rotations card header: coverage line); `docs/data-model.md`
- Test: `tests/core/recipients.test.mjs`

**Interfaces:**
- Consumes: `directoryOf`, `gpnKey` (Task 5); rotation field `lastModifiedBy`.
- Produces: `ownerGpnOf(sourceRef) → string` (the Global Constraints regex, then `gpnKey`).
- Produces: the rule level of `resolveRecipients`:
  - `modifier`: `directoryOf(v).get(gpnKey(item.lastModifiedBy))`;
  - `owner`: `directoryOf(v).get(ownerGpnOf(item.sourceRef))`;
  - `both`: modifier first, then owner, de-duplicated.
  - Found people become `to: [{ name, email }]` with `via: 'rule'` and `rule` set to the first matching kind.
- Produces: the coverage line on the Rotations card: "Person found for ‹n› of ‹m› accounts (‹h› by hand, ‹l› list, ‹r› rule) · ‹none› go to the team mailbox".

- [ ] **Step 1: Write the failing tests:**
  - `rule: off by default`: a matching directory person is ignored (`via: 'none'`).
  - `rule: last modifier`: `lastModifiedBy: '00123456'` with directory GPN `123456` → `to` = that person, `rule: 'modifier'`.
  - `rule: owner from the object name`: `sourceRef: 'PasswordWallet-linkedin.com-12345678'` → the owner. `'…-corp_brand'` → nobody.
  - `rule: both, modifier first, de-duplicated`.
  - `rule: a technical modifier reaches nobody`: `lastModifiedBy: 'svc-onboard'` → `via: 'none'`.
  - `rule: the list beats the rule`.
  - `reminders: coverage counts rule hits`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the rule level, the setting select ("Off" / "Last modifier" / "Owner (from the object name)" / "Both, last modifier first"), the coverage line and the docs.
- [ ] **Step 4: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app`. Expected: PASS.
- [ ] **Step 5: Commit** "Recipient rule from the HR directory; coverage".

## Slice B — seeing and picking

### Task 7: *Reminder to* column, account panel, people picker

**Files:**
- Modify: `core/recipients.js` (`pickerPeople`); `app/src/05-ui.js` (Rotations column, drawer section, picker, actions); `app/src/shell.html` (styles for `.av`, `.av-stack`, `.chip`, `.suggest`, once)
- Test: `tests/core/recipients.test.mjs`, `tests/app.test.js`

**Interfaces:**
- Consumes: `resolveRecipients`, `directoryOf`, `c.recipientOverrides`, `recipients_set`/`recipients_reset` commands.
- Produces: `pickerPeople(c, v) → [{ email, name, gpn?, rank?, division?, from: 'directory' | 'list' | 'person', count? }]`, one entry per normalised e-mail.
  - Sources: the directory first, then list rows (`count` = accounts the e-mail appears on), then tool people with an e-mail.
  - Name priority: directory, then the most frequent list `person`, then the tool person.
  - Memoised per view.
- Produces: `searchPeople(entries, query, limit = 8) → entries`. Empty for fewer than 2 characters. Case-insensitive substring on name, e-mail and GPN. Entries whose name starts with the query come first.
- **UI, Rotations table:** column *Reminder to* after *Due*, built from `resolveRecipients`.
  - Up to three grey initials circles; hover (`title`) gives "Name <email>"; then `+N`.
  - `✎` after hand-set accounts.
  - A dashed `TM` circle when `via: 'none'`.
  - In team mode the header `title` reads "What per-person mode would send".
- **UI, drawer section *Reminder to*:**
  - the chips (initials + name; × for admins);
  - for admins, an input with suggestions (initials, name, e-mail, "rank · division" or "List: N accounts" / "Tool person"). Arrow keys move, Enter or a click adds, Backspace on an empty input removes the last chip. A full e-mail that matches nobody offers "Use ‹address›";
  - every change sends one `recipients_set` with the whole new To list and `label` = the account name, then toasts "Recipients saved";
  - a source line: "from list ‹source name›, imported ‹date›", "via rule: last modifier / owner", or "✎ set by hand by ‹name›, ‹date›" with a *Back to list* link (`recipients_reset`);
  - *Copy (CC)* read-only: team mailbox + list CC;
  - *Last reminded* from `c.reminders`, excluding `kind: 'test'`.
  - Non-admins see the chips without input or ×.

- [ ] **Step 1: Write the failing core tests:**
  - `picker: one entry per e-mail, directory name wins`;
  - `picker: list count`;
  - `picker: search needs two characters and puts name-prefix matches first`;
  - `picker: search by GPN`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** `pickerPeople`, `searchPeople` and the UI.
- [ ] **Step 4: Add the browser test** `recipients: pick by hand and back to list`. Demo mode, with the vault sample, the recipient sample and the directory sample imported:
  - the column shows initials for a list account;
  - open a list account and type two letters of a directory person; the suggestion shows rank · division;
  - add the person: the toast appears, the column shows `✎`, and the source line says set by hand;
  - *Back to list* restores the list chips;
  - as a non-admin person, no input is shown.
- [ ] **Step 5: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app`. Expected: PASS.
- [ ] **Step 6: Commit** "Reminder recipients in the Rotations list and a people picker in the account panel".

## Slice C — recipient groups

### Task 8: Groups — config, expansion, Settings card, picker, import by name

**Files:**
- Modify: `core/replay.js` (`CONFIG_TYPES`, `c.groups`, cases, `group-in-use`); `core/execute.js` (`CONFIG_COMMANDS`); `core/recipients.js` (expansion; group rows of the list; `pickerPeople`/`searchPeople` include groups); `app/src/05-ui.js` (Settings › People card *Recipient groups*, group panel, group chips, `describeEvent`); `samples/sample-reminder-recipients.csv` (one row naming a group, without an e-mail); `docs/data-model.md`
- Test: `tests/core/recipients.test.mjs`, `tests/app.test.js`

**Interfaces:**
- Produces: replay `c.groups: { [id]: { id, name, description, members: [{ name, email, gpn? }], by, at } }`. Events: `group_upsert` (whole group) and `group_remove { id }`. `group_remove` is invalid with reason `group-in-use` while any `c.recipientOverrides` entry has `{ group: id }`.
- Produces: execute validation:
  - `group_upsert` needs an id matching `^[a-z0-9-]+$`, a non-empty name, and members with valid e-mails ("each member needs an e-mail address");
  - its name must be unique, case-insensitive, among the other groups ("a group with this name exists");
  - `group_remove` of a group in use → "group is used by: ‹labels›".
- Produces: expansion inside `resolveRecipients`. A `{ group }` entry, from a hand-set list or from a list row whose e-mail is empty and whose `person` equals a group name (case-insensitive), becomes the group's members. A missing group adds nothing. The resolved `to` is de-duplicated by e-mail. The result gains `groups: [{ id, name }]`, so the drawer can show group chips.
- Produces: `pickerPeople` group entries `{ group: id, name, count: members.length, from: 'group' }`, listed first by `searchPeople` under a *Groups* heading. Groups are never members of groups.
- Produces: the Settings card *Recipient groups*.
  - One row per group: name, member initials, "N members", "used by N accounts".
  - A flag "‹k› members not in the HR directory any more", for members whose GPN (if stored) or e-mail is absent from `directoryOf(v)`, shown only when a directory exists.
  - *New group* and *Edit* open a panel with name, description and the people picker, without groups; *Save* sends one `group_upsert`.
  - *Remove* is disabled with a tooltip while the group is in use.
- Produces: `describeEvent` texts: "saved recipient group ‹name› (‹n› members)" and "removed a recipient group".

- [ ] **Step 1: Write the failing tests:**
  - `groups: a hand-set group expands to its members`.
  - `groups: a member reached directly and via a group gets one entry`.
  - `groups: a member change applies to every account at the next digest`.
  - `groups: a list row naming a group expands`.
  - `groups: a missing group falls back to the team`: `via: 'none'` when nothing else matches.
  - `groups: removal refused while in use`, in execute and in replay (two offline admins: set, then remove → the remove is `invalid` / `group-in-use`).
  - `groups: names unique`.
  - `groups: only admins`.
  - `groups: picker lists groups first`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the core, the UI, the sample row and the docs.
- [ ] **Step 4: Add the browser test** `groups: build, pick, refuse removal`. Create a group of two directory people in Settings › People, pick it on an account (a group chip shows, hover lists the members), check that *Remove* is disabled, reset the account, then remove the group.
- [ ] **Step 5: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && npm run test:app`. Expected: PASS.
- [ ] **Step 6: Commit** "Recipient groups: build in Settings, pick on accounts, expand in reminders".

## Wrap-up

### Task 9: End to end, docs, installer

**Files:**
- Modify: `docs/use-cases/social-media-password-rotation.md` (stage 2 = this design; go-live checklist per person); `docs/superpowers/plans/README.md` (row for this plan; Plan 5 stage 2 replaced); `power-automate/EINRICHTEN.md` (German: order setup → stage 1 test → per-person test, as spec 5.9)
- Regenerate: `install_access_approvals.py`
- Test: `tests/app.test.js`

- [ ] **Step 1: Add the browser test** `person mode end to end`. Demo mode: import the vault, directory and recipient samples; set mode *Per person*, rule *Last modifier* and a test address. Then check:
  - `state/digest.json` (via the demo digest download) has `test: true`;
  - every group's `to` is the test address, and one group per person exists;
  - the `__none__` group holds the `svc-onboard` account;
  - `coverage` sums to the dated accounts;
  - after clearing the test address, the groups' `to` are the real people.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && python3 scripts/build_flow_definitions.py --check && python3 scripts/build_installer.py && cd tests && npm run test:core && npm test && cd .. && python3 tests/test_flow_definitions.py && python3 tests/test_make_directory.py && bash scripts/check_public_safe.sh --tree`. Expected: all PASS.
- [ ] **Step 3: Update** the three docs.
- [ ] **Step 4: Commit** "Per-person reminders: end-to-end test, docs, installer".

## Not in this plan

- Line-manager escalation mails; owner CC per account; cadences other than weekly.
- Sending from the team mailbox (Send-As); a later flow-only change.
- Groups in approval workflows (spec section 8, separate project).
- A live directory lookup (Graph).
- Michael's steps on the work machine (spec 5.9): setup, stage 1 test, per-person test, the HR data owner's OK before the first real directory import, and a check that the import-stamp flow copes with a full directory import (spec 5.0, *Size*).

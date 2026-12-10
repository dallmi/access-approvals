# Approval Desk — Plan 5: Password-Rotation Reminders per Community Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Monday, the Access Admins of each social-media community get one mail. It lists their accounts whose password is due within 30 days or overdue. The data comes from the two manual exports (vault rotation report, entitlement report), and the team sees in the tool who was reminded when.

**Architecture:** Three layers, as before:
- **Import (UI, `app/src/`):**
  - a **row filter** per source, so a global export brings in only the team's rows;
  - new mappable fields (`safe`, `community`, `lastModifiedBy`, `email`).
- **Core (`core/`, pure):**
  - `community.js` resolves the community of rotation and access items: a mapped column, a table kept in the tool, or a pattern on the safe or entitlement name;
  - `reminders.js` builds the per-community reminder block of the digest, with recipients from the Access records, the CC address and a freshness guard;
  - replay learns two config events (`community_set`, `community_remove`) and one flow event (`reminder_sent`, the send log).
- **Flow (`scripts/build_flow_definitions.py`):** a new weekly flow reads the digest, recomputes days left and mails each community. It writes one `reminder_sent` event per mail into `events/`.

**Tech Stack:** plain JavaScript ES modules (core), the bundled single-file UI (`scripts/build_app.py` → `app/access-approvals.html`), `node --test` for core, Playwright for the UI, Python stdlib for the build scripts and the flow definitions.

**Spec:** [`docs/use-cases/social-media-password-rotation.md`](../../use-cases/social-media-password-rotation.md): requirements R1–R8, the two column catalogues, *The join that everything depends on*, *Changes to the tool* 1–6, *Open checks*, *Data minimisation*. The Approval Desk spec [`../specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md) still governs the replay rules (5.6), storage names (5.8) and the digest (*Reminders*, 5.11).

**Start from:** Plan 2 merged into `main`; it is finished on branch `approval-desk-plan-2`, merge pending. If it is not merged yet, branch `approval-desk-plan-5` from `approval-desk-plan-2`, not from `main`. This plan uses Plan 2's `isImporter`, `c.touch`, `metrics.js` and the `CORE_ORDER` with `metrics`.

**Deadline:** the first 30-day reminders fall due around **17 Dec 2026**. All seven tasks are needed for the first real run. Task order = dependency order.

## Global Constraints

- **The digest keeps every field it has today** (spec *Reminders*, 5.11). The new data goes into one new key, `rotationReminders`. The weekday reminder flow keeps working unchanged.
- **Storage names do not change** (5.8). New event types only:
  - `community_set`, `community_remove`: configuration, admin-only, in `CONFIG_TYPES` and `CONFIG_COMMANDS`;
  - `reminder_sent`: written by the flow, valid only from a flow account (`settings.flowAccounts`) or in demo mode. It is never a command: `execute` keeps refusing unknown types.
- **Core stays pure:** no DOM, no I/O, no clock; time comes in as `now`. Patterns from the settings are compiled in a `try`; an invalid pattern resolves nothing and is reported, never thrown.
- **Requirement values, copied from the spec:**
  - first reminder **30 days** before expiry, then **every 7 days**, still every 7 days while overdue, **stop** once rotated (R3);
  - To = all Access Admins of the community, CC = the team's shared mailbox (R4);
  - the mail shows community, account, expiry date, days left or overdue (R5);
  - no reminder from an import older than **14 days**; a warning goes to the team instead (R6).
- **Data minimisation:** import only mapped columns. From the entitlement export: e-mail, name, entitlement name, status, validity. Never IDs of persons, line manager, OU, hierarchy or owners.
- **Generated files are rebuilt, never edited by hand:**
  - `python3 scripts/build_app.py` after `app/src/`, `core/` or `workflows/`;
  - `python3 scripts/build_flow_definitions.py` after flow changes;
  - `python3 scripts/build_installer.py` after any bundled file.
  - The pre-commit hook refuses outdated builds.
- **Public repository:**
  - invented samples only, `example.com` addresses, no real safe, community or entitlement names;
  - no brand name, no tenant addresses;
  - the CC mailbox is a setting, never a default in code.
- **UI:** existing classes (`.card`, `.kpi`, `.pill`, tables), no new colours.

## Review Focus

1. **The global export changes its columns, and a filter column disappears.**
   - Expected: the import is blocked with "Filter column ‹X› is not in this export". Passing every row would put other teams' accounts into the reminders.
   - Task 1 test `rowfilter: a missing filter column blocks`.
2. **A community without any valid Access Admin.**
   - Possible causes: none imported, all expired, or no e-mail.
   - Expected: its accounts still appear, with `to: []` and `noAdmins: true`. The flow mails the team instead of nobody.
   - Task 4 test `reminders: community without admins goes to the team`.
3. **An account whose community cannot be resolved.**
   - Expected: it lands in the group `community: null` (shown as "No community") and goes to the team. It is never dropped silently.
   - Task 2 test `community: unresolved stays visible`; Task 4 test `reminders: unassigned accounts are a group of their own`.
4. **Localised and odd cells in the exports.**
   - `FALSCH`/`WAHR` booleans, `9999-12-31` "no end", leading zeros in IDs, empty cells.
   - Expected: the filter treats `false`, `falsch`, `no`, `nein` and `0` as false and `true`, `wahr`, `yes`, `ja` and `1` as true. `9999-12-31` counts as not expired. IDs stay text.
   - Task 1 test `rowfilter: localised booleans`; Task 4 test `reminders: far-future validity counts as valid`.
5. **The digest is days older than the Monday run, or the imports are stale.**
   - Expected: the flow recomputes days left from `nextDue`. The digest carries every dated account of the reminded communities, not only those within 30 days at write time. `freshUntil` blocks all community mails after the oldest feeding import is 14 days old.
   - Task 4 tests `reminders: accounts beyond the lead time are included` and `reminders: stale import holds the reminders`.

---

### Task 1: Row filter per source

**Files:**
- Create: `core/rowfilter.js`
- Modify: `app/src/05-ui.js` (`wizSetup`, `wizNormalize`, `wizBlocked`, `renderWizard`, `commitImport`, change handler), `scripts/build_app.py` (`CORE_ORDER`: `rowfilter` after `util`)
- Test: `tests/core/rowfilter.test.mjs` (new), `tests/app.test.js`

**Interfaces:**
- Produces, in `core/rowfilter.js`:
  - `FILTER_OPS = ['equals', 'not', 'prefix', 'contains', 'is-true', 'is-false']`
  - `rowFilterCheck(filter, headers) → { ok: boolean, missing: string[] }`. `missing` holds the filter columns absent from `headers`, compared trimmed.
  - `applyRowFilter(filter, headers, rows) → { kept: rows[], dropped: number, missing: string[] }`. `filter` is `[{ column, op, value }]`, all conditions must hold (AND). An empty or absent filter keeps every row.
  - Matching compares `norm()` of the cell and of `value`, so it ignores case and surrounding spaces.
  - `is-true` matches `true`, `wahr`, `yes`, `ja`, `1`, `x`. `is-false` matches `false`, `falsch`, `no`, `nein`, `0` and the empty cell.
- Source config gains `rowFilter`, saved with `source_upsert` like `mapping`. `commitImport`'s `changed` check includes it.
- Wizard step "Keep only rows where…" (after the mapping):
  - one line per condition: column select, op select, value input (hidden for `is-true` and `is-false`), and a remove button;
  - an "Add condition" button;
  - in the preview: "N rows kept, M filtered out".
  - With `missing` not empty, the import button is disabled and a `.banner.warn` reads "Filter column ‹X› is not in this export".

- [ ] **Step 1: Write the failing core tests** in `tests/core/rowfilter.test.mjs`:
  - `rowfilter: and of conditions`: headers `['Team','SAFE','Deleted']`, rows `[['Social','SM-1-a','FALSE'],['Social','UX-2','FALSE'],['Other','SM-3-b','FALSE'],['Social','SM-4-c','TRUE']]`, filter `[{column:'Team',op:'equals',value:'social'},{column:'SAFE',op:'prefix',value:'SM-'},{column:'Deleted',op:'is-false'}]` → `kept` = first row only, `dropped === 3`.
  - `rowfilter: localised booleans`: `is-false` keeps `FALSCH`, `nein`, `0`, `''`; `is-true` keeps `WAHR`, `ja`, `1`, `x`.
  - `rowfilter: contains and not`: `{column:'AccessRightName',op:'contains',value:'pwadm'}` keeps `SM_X_PWADM`; `{column:'Status',op:'not',value:'Obsolete'}` drops `obsolete`.
  - `rowfilter: a missing filter column blocks`: `rowFilterCheck([{column:'Team',op:'equals',value:'x'}], ['SAFE'])` → `{ ok:false, missing:['Team'] }`; `applyRowFilter` returns the same `missing` and `kept: []`.
  - `rowfilter: no filter keeps all`: `applyRowFilter(undefined, h, rows).kept.length === rows.length`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: the new tests FAIL (module not found).
- [ ] **Step 3: Implement** `core/rowfilter.js`. Wire it into `wizNormalize`: filter the data rows before mapping, return `warn.filtered` and `warn.filterMissing`. Add the wizard step, store `wiz.rowFilter` (pre-filled from the saved source), extend `commitImport`, and add `rowfilter` to `CORE_ORDER`.
- [ ] **Step 4: Write the failing UI test** in `tests/app.test.js`, `import: row filter is applied and remembered`: import a CSV with a `Team` column and the filter `Team equals Social`. The preview says "2 rows kept, 1 filtered out". After the import, the Rotations tab shows 2 rows. Importing the same file again pre-fills the condition.
- [ ] **Step 5: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && node app.test.js`. Expected: PASS.
- [ ] **Step 6: Commit** with the message "Row filter per source: keep only the team's rows of a global export".

### Task 2: Community on rotation and access items

**Files:**
- Create: `core/community.js`
- Modify:
  - `core/util.js` (`DEFAULT_SETTINGS`);
  - `core/replay.js` (`CONFIG_TYPES`, cases, `c.communities`);
  - `core/execute.js` (`CONFIG_COMMANDS`);
  - `core/access.js` (`deriveAccess` sets `it.community`, `it.communityVia`);
  - `app/src/01-util.js` (`KINDS` fields);
  - `scripts/build_app.py` (`CORE_ORDER`: `community` before `access`).
- Test: `tests/core/community.test.mjs` (new)

**Interfaces:**
- New `KINDS` fields, appended at the end of each list so existing mappings keep their order:
  - rotation: `['safe', 'Safe', 'text', ['safe', 'vault', 'folder', 'container']]`, `['community', 'Community', 'text', ['community', 'team', 'businessunit', 'unit']]`, `['lastModifiedBy', 'Last changed by', 'text', ['lastmodifiedby', 'changedby', 'modifiedby', 'lastchangedby']]`;
  - access: `['email', 'E-mail', 'text', ['emailaddress', 'email', 'mail', 'e-mail']]`, `['community', 'Community', 'text', ['community', 'team', 'businessunit']]`.
- `DEFAULT_SETTINGS` gains:
  - `communityFromSafe: ''`: a pattern applied to `safe` (rotation);
  - `communityFromAccess: ''`: a pattern applied to `account`, then `accessRole` (access).
  - A pattern's first capture group, or else the whole match, is the community key.
- Replay:
  - `c.communities = {}`, keyed `norm(match)` → `{ match, community }`;
  - `community_set { match, community }` sets it, `community_remove { match }` deletes it; both replace the object, like aliases.
  - `execute` validates: `match` and `community` are required, and `community_remove` needs `match`.
- Produces, in `core/community.js`:
  - `compilePattern(src) → { re: RegExp|null, error: string|null }`: case-insensitive, cached by source string, `error` is the `SyntaxError` message.
  - `communityOf(c, kind, record) → { community: string|null, via: 'column'|'table'|'pattern'|null }`. Resolution order:
    1. `record.community` (trimmed), via `column`;
    2. `c.communities[norm(record.safe)]`, then `c.communities[norm(record.account)]`, via `table`;
    3. the pattern for the kind, matched on `safe` for rotation, or on `account` then `accessRole` for access, via `pattern`. The captured key is renamed through `c.communities[norm(key)]` when an entry exists.
    4. otherwise `{ community: null, via: null }`.
  - `communityPatternErrors(c) → [{ setting, error }]`, for the Settings view.
- `deriveAccess` sets `it.community` and `it.communityVia` on rotation and access items only.

- [ ] **Step 1: Write the failing tests** in `tests/core/community.test.mjs`. Use a `world()` like `metrics.test.mjs`, in stamp mode, with Anna as admin and importer.
  - `community: column wins`: a rotation record with `community: 'Retail'` and `safe: 'SM-7-x'`, plus the pattern `^SM-([^-]+)-`, → `Retail`, via `column`.
  - `community: table by safe, then by account`: `community_set {match:'SM-7-x', community:'Retail'}` → `Retail`, via `table`. Without it, `community_set {match:'@ceo', community:'Exec'}` on the record's account → `Exec`.
  - `community: pattern with rename`: pattern `^SM-([^-]+)-` on `SM-7-x` gives `7`. With `community_set {match:'7', community:'Retail'}` it gives `Retail`, via `pattern`.
  - `community: access pattern on the entitlement name`: an access record `{ person:'nina@example.com', account:'COMM_7_PWADM' }` with `communityFromAccess: '^COMM_([^_]+)_'` → `7`.
  - `community: unresolved stays visible`: no column, table or pattern → `it.community === null`, and the item is still in `view.rotations`.
  - `community: invalid pattern`: `communityFromSafe: '(['` → `community === null`, and `communityPatternErrors(c)` has one entry for `communityFromSafe`. No throw.
  - `community_set is admin-only`: signed by Lea (no admin) → validity `invalid`, reason as for other config events; `execute` without `match` returns `{ error: 'match and community are required' }`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement**, add `community` to `CORE_ORDER`, and run `python3 scripts/build_app.py`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`. Expected: PASS. The golden parity test is unchanged, because items without the new fields get `community: null`. If parity compares item shapes, add the two keys to the reduced shape in `tests/golden/reduce.js` and document it there.
- [ ] **Step 5: Commit** with the message "Community on rotation and access items: column, table or pattern on safe and entitlement names".

### Task 3: Rotation rules (R7): initial password vs. real rotation

**Files:**
- Modify: `core/util.js` (`DEFAULT_SETTINGS`), `core/access.js` (rotation branch of `deriveAccess`)
- Test: `tests/core/rotationrule.test.mjs` (new, same `world()` as `community.test.mjs`)

**Interfaces:**
- `DEFAULT_SETTINGS` gains `onboardingUsers: []` (a list of user ids, matched with `norm`) and `onboardingDate: null` (an ISO date).
- On every rotation item, `it.initialPassword` (boolean) is true when either holds:
  - `norm(r.lastModifiedBy)` is in `list(c.settings.onboardingUsers)` normalised;
  - `onboardingDate` is set and `r.lastRotated` is on or before it.
- It changes no due date: `nextDue` from the source still wins, and the setting `defaultRotationDays` (to be set to 180) is only the fallback.

- [ ] **Step 1: Write the failing tests:**
  - `rotation rule: onboarding user means initial password`: `onboardingUsers: ['svc_onboard']`, a record with `lastModifiedBy: 'SVC_ONBOARD'` → `true`; with `lastModifiedBy: 'u123'` → `false`.
  - `rotation rule: changed on or before the onboarding date`: `onboardingDate: '2026-07-15'`, `lastRotated: '2026-07-15'` → `true`; `'2026-07-16'` → `false`.
  - `rotation rule: no settings, no flag`: defaults → `false` for every record.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cd tests && npm run test:core`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Rotation rule (R7): mark accounts still on the onboarding password".

### Task 4: Recipients, reminder block in the digest, freshness guard

**Files:**
- Create: `core/reminders.js`
- Modify: `core/util.js` (`DEFAULT_SETTINGS`), `core/digest.js` (new key), `scripts/build_app.py` (`CORE_ORDER`: `reminders` before `digest`)
- Test: `tests/core/reminders.test.mjs` (new)

**Interfaces:**
- `DEFAULT_SETTINGS` gains:
  - `reminderLeadDays: 30`
  - `reminderMaxImportAgeDays: 14`
  - `reminderCc: ''`
  - `communityAdminRole: ''`: matched with `contains` on `accessRole`, else on `account`. Empty means every access record of the community.
- Produces, in `core/reminders.js`:
  - `communityAdmins(c, view, community, now) → [{ name, email, expiresAt }]`.
    - Taken from `view.access` items with `it.community === community` that match `communityAdminRole` and are not expired: no `expiresAt`, or `daysLeft >= 0`.
    - `email` = `r.email`, else `r.person` when it contains `@`, else the e-mail of a person in `c.people` whose name equals `r.person` (`norm`).
    - Without an e-mail the entry is dropped. Entries are unique by lower-cased e-mail and sorted by e-mail.
  - `rotationReminders(c, view, now) → RotationReminders`:

```
RotationReminders = {
  leadDays, cc: [emails from reminderCc, comma-separated], maxImportAgeDays,
  freshUntil: ISO date | null,      // min over feeding sources of (date of latest importedAt + maxImportAgeDays); null if a feeding source has no import
  feedingSources: [{ name, kind, lastImport, freshUntil }],   // every rotation source, and every access source with at least one item that has a community
  communities: [{                   // one per community of a rotation item with a due date, sorted by name; the null community last
    community: string | null,       // null = "No community"
    to: [emails], noAdmins: boolean,
    accounts: [{ key, account, platform, safe, nextDue, daysLeft, status, initialPassword }]   // every dated rotation item of the community, sorted by nextDue
  }]
}
```

  `daysLeft` is as of `now`; the flow recomputes it. Accounts **beyond** `leadDays` are included, so a digest written days before the run misses nobody (Review Focus 5).
- `buildDigest` returns everything it returns today plus `rotationReminders: rotationReminders(c, v, now)`.

- [ ] **Step 1: Write the failing tests** in `tests/core/reminders.test.mjs`. Use one rotation source and one access source, `communityFromSafe` and `communityFromAccess` set, and `NOW = 2026-12-14T07:00:00Z`.
  - `reminders: admins of the community`: two valid admins of `7` and one of `8`. Community `7` has `to` with both e-mails sorted, and `noAdmins === false`.
  - `reminders: expired entitlement drops out`: an admin with `expiresAt` 2026-12-01 is not in `to`.
  - `reminders: far-future validity counts as valid`: `expiresAt` 9999-12-31 is in `to`.
  - `reminders: admin role filter`: `communityAdminRole: 'PWADM'` keeps `COMM_7_PWADM` and drops `COMM_7_USERS`.
  - `reminders: e-mail from person or people`: `person: 'nina@example.com'` and no `email` → that address; `person: 'Anna Keller'` → Anna's address from `c.people`; an unknown name without e-mail → no entry.
  - `reminders: community without admins goes to the team`: community `9` with accounts and no access records → `to: []`, `noAdmins: true`.
  - `reminders: unassigned accounts are a group of their own`: an account without a community is in the last group with `community: null`.
  - `reminders: accounts beyond the lead time are included`: a due date 40 days ahead is in `accounts` with `daysLeft === 40`.
  - `reminders: stale import holds the reminders`: the rotation import is from 2026-11-20 and the access import from 2026-12-10. `freshUntil === '2026-12-04'`, and both sources are listed in `feedingSources`.
  - `reminders: cc from the setting`: `reminderCc: 'team@example.com, '` → `cc` equals `['team@example.com']`; the default → `[]`.
  - `digest keeps its fields`: the keys of `buildDigest(...)` are the previous keys plus `rotationReminders`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement**, add `reminders` to `CORE_ORDER`, and run `python3 scripts/build_app.py`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Reminder block per community in the digest: admins from the entitlement export, CC, freshness guard".

### Task 5: Weekly rotation-reminder flow and the send log

**Files:**
- Modify:
  - `scripts/build_flow_definitions.py`: new `rotation_reminder()`, and `render()` gains `"rotation-reminder"`;
  - `core/replay.js`: `reminder_sent` case, `c.reminders`, `c.lastReminded`.
- Create: `power-automate/rotation-reminder-flow.md` (manual build table, as in `reminder-flow.md`)
- Regenerate: `power-automate/definitions/rotation-reminder.json`
- Test: `tests/test_flow_definitions.py` (the existing checks now cover the new file, plus the new checks below), `tests/core/reminders.test.mjs`

**Interfaces:**
- **Event** `reminder_sent`, written by the flow into `events/`, with the same file naming as `approval_completed`:

```
{ id, type: 'reminder_sent', at, by: 'Power Automate',
  payload: { community: string|null, kind: 'reminder' | 'no-admins' | 'held', to: [emails], cc: [emails], itemKeys: [keys], reason?: 'stale-import' } }
```

- **Replay:**
  - The event is valid only when its signer is in `settings.flowAccounts` (demo: always). Otherwise it is invalid with reason `not-flow-account`, the same check as `approval_completed`.
  - Valid events append `{ at: t, community, kind, to, cc, itemKeys, eventId }` to `c.reminders`.
  - Valid events set `c.lastReminded[key] = t` for each `itemKeys` entry.
- **Flow** `Approval Desk - weekly rotation reminder`. Trigger: Recurrence, weekly, Monday 08:00, W. Europe Standard Time.
  1. **Read the digest:** get `state/digest.json`, compose `Digest`, compose `Today`, and set `R` = `outputs('Digest')?['rotationReminders']`.
  2. **Condition `Fresh`:** `@and(not(empty(R?['freshUntil'])), lessOrEquals(outputs('Today'), R?['freshUntil']))`.
     - **No:**
       - send one mail to `join(teamEmails, ';')` with the subject "Rotation reminders held: exports older than @{R?['maxImportAgeDays']} days" and a table of `feedingSources`;
       - write one `reminder_sent` with `kind: 'held'`, `reason: 'stale-import'`, `community: null`, empty lists.
     - **Yes:** *Apply to each* over `R?['communities']`, concurrency 1:
       - **Select `Accounts`:** days left recomputed as in the weekday flow's block A.
       - **Query `Due`:** `@lessOrEquals(item()?['Days left'], R?['leadDays'])`.
       - **Condition** `length(body('Due')) > 0`, then **condition** `noAdmins`:
         - **Yes:** mail to `teamEmails` with the subject "No Access Admin found: @{community or 'No community'}"; write `kind: 'no-admins'`.
         - **No:** mail To `join(to, ';')`, CC `join(R?['cc'], ';')`, with the subject "Password rotation due: @{community} - @{length(body('Due'))} account(s)" and an HTML table of Community, Account, Platform, Due, Days left (negative = overdue); write `kind: 'reminder'` with `itemKeys` = the keys of `Due`.
- Copy of the mail body (fixed): "These passwords of community ‹X› are due within 30 days or overdue. Please change them in the vault. This reminder repeats every Monday until the password is rotated." Then the table. Then "Data as of ‹generatedAt›."

- [ ] **Step 1: Write the failing tests:**
  - In `tests/test_flow_definitions.py`:
    - `rotation-reminder.json` exists;
    - its trigger is weekly on Monday only;
    - every `runAfter` target exists in its scope;
    - the *Apply to each* has concurrency 1;
    - each of the three branches has a `CreateFile` into `__FOLDER__/events` whose body's `type` is `reminder_sent`;
    - only the three placeholders occur.
  - In `tests/core/reminders.test.mjs`:
    - `send log: a reminder from the flow account counts`: `flowAccounts: ['flow@example.com']`, a `reminder_sent` signed by the flow account → `c.reminders.length === 1`, and `c.lastReminded[key]` equals its rule time;
    - `send log: a reminder signed by a person is invalid`: signed by Lea → invalid `not-flow-account`, and `c.reminders` stays empty;
    - `send log: execute refuses it`: `execute(..., { type: 'reminder_sent' })` → `{ error: 'unknown command: reminder_sent' }`.
- [ ] **Step 2: Run** `python3 tests/test_flow_definitions.py` and `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the replay case and `rotation_reminder()`. Run `python3 scripts/build_flow_definitions.py`. Write `power-automate/rotation-reminder-flow.md`: build table, the *held* and *no-admins* branches, the co-owner note, and "add the flow's account to Settings › Workflows › Flow accounts, or the send log is ignored".
- [ ] **Step 4: Run** `python3 tests/test_flow_definitions.py`, `python3 scripts/build_flow_definitions.py --check`, `cd tests && npm run test:core`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Weekly rotation-reminder flow per community, with the send log as reminder_sent events".

### Task 6: UI — communities, reminder settings, rotations view, send log

**Files:**
- Modify: `app/src/05-ui.js` (`vRotations` and `ROT_COLS`, `vGeneral`, the action handlers, the activity text for `reminder_sent`, `vOverview` banner), `app/src/04-model.js` (if a `reminderView()` helper keeps the views tidy)
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js` (demo mode), `tests/identity.test.js` (one stamped case)

**Interfaces:**
- Consumes:
  - `it.community`, `it.communityVia`, `it.initialPassword`;
  - `communityAdmins`, `rotationReminders`, `communityPatternErrors`;
  - `c.lastReminded`, `c.reminders`.
- Produces:
  - **Rotations tab:**
    - new columns *Community* ("No community" in a `.pill` when null), *Access Admins* (the number, with names in a `title`), and *Last reminded* (date, or "—");
    - a pill `Initial password` next to the status when `initialPassword` is true;
    - a filter select *Community*;
    - the CSV export includes the new columns.
  - **Settings › General, a card "Rotation reminders"** (admin-only like the other settings). Each field is saved with `settings_set`:
    - *Community from safe name (pattern)* and *Community from entitlement name (pattern)*, each with a live line "e.g. ‹first safe› → ‹result›", and an error line from `communityPatternErrors`;
    - *Access Admin entitlement contains*;
    - *Remind from (days before due)*, default 30;
    - *Hold reminders when an import is older than (days)*, default 14;
    - *CC address(es)*;
    - *Onboarding user ids* and *Onboarding date*.
  - **Settings › General, a card "Communities"** that works like the aliases card:
    - add "safe, account or key → community" with `community_set`, remove with `community_remove`;
    - list the communities in use with their account and admin counts;
    - list the safes without a community (at most 20, then "and N more").
  - **Overview:** when `rotationReminders.freshUntil` is before today, or null while rotation data exists, show a `.banner.warn` "Rotation reminders are on hold: import fresh exports (‹sources›)".
  - **Activity:** `reminder_sent` reads:
    - "Reminder sent for ‹community› to N people (M accounts)";
    - "Reminders held: exports too old";
    - "No Access Admin for ‹community›: sent to the team".

- [ ] **Step 1: Write the failing UI tests** (demo mode unless stated):
  - `rotations show community and admins`: import a rotation CSV with `safe`, set the pattern, and import an access CSV with `email` and the entitlement. The Rotations tab shows the community and "2" admins, and the *Community* filter narrows the table.
  - `communities card maps a safe`: add `SM-9-z → Retail` in the card, and the row for that safe shows `Retail`.
  - `invalid pattern is reported, not fatal`: enter `([` and the error line appears; the page has no uncaught error.
  - `held banner`: with a rotation import dated 20 days ago, the Overview shows the hold banner.
  - Stamped folder (`identity.test.js`), `send log shows in activity and rotations`: a `reminder_sent` signed by the flow account shows its Activity text, and *Last reminded* is set on the item.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node app.test.js && node identity.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, then rebuild the app and the installer.
- [ ] **Step 4: Run** `cd tests && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "UI: communities, reminder settings, community and admins on rotations, send log in activity".

### Task 7: Samples, end-to-end check, docs

**Files:**
- Create:
  - `samples/sample-vault-rotations.csv`: invented, with the 26 catalogue column names, about 12 rows. Rows from three teams; `SAFE`s `SM-101-a`, `SM-101-b`, `SM-102-a`, `SM-103-a`, plus non-social safes; one deleted row; due dates spread −10…+60 days around 2026-12-14; one row by an onboarding user id.
  - `samples/sample-entitlements.csv`: invented, with the catalogue's column names for the kept fields plus two dropped ones, about 10 rows. PWADM and USERS entitlements for communities 101 and 102 (none for 103); one `Obsolete`, one technical identity, one `9999-12-31`, one expired. Addresses `@example.com`.
- Modify:
  - `docs/use-cases/social-media-password-rotation.md`: status line; "Changes to the tool" becomes "Implemented in Plan 5" with the setting names; a section *Go-live checklist* holding the *Open checks* with where each is set in the tool;
  - `docs/data-model.md`: the events `community_set`, `community_remove`, `reminder_sent`; the source field `rowFilter`; the digest key `rotationReminders`;
  - `README.md`: one paragraph, links;
  - `docs/superpowers/plans/README.md`: Plan 5 status.
- Regenerate: `install_access_approvals.py` (the samples are bundled)
- Test: `tests/app.test.js`, `reminders end to end with the samples`

- [ ] **Step 1: Write the failing end-to-end test** in demo mode:
  1. Import `sample-vault-rotations.csv` with the filter `Team equals Social Media`, `SAFE prefix SM-`, `Deleted is-false`.
  2. Import `sample-entitlements.csv` with the filter `Status equals Active`, `PersonaType equals Human`, `AccessRightName contains PWADM`.
  3. Set the patterns, `communityAdminRole: 'PWADM'`, `reminderCc: 'team@example.com'`.
  4. Read the digest the app writes (the test's folder stand-in) and assert:
     - three communities plus none unassigned;
     - `101` has two admins;
     - `103` has `noAdmins: true`;
     - no non-social safe appears;
     - the onboarding row has `initialPassword: true`;
     - `cc` equals `['team@example.com']`.
- [ ] **Step 2: Run** `cd tests && node app.test.js`. Expected: FAIL until the samples exist, then PASS.
- [ ] **Step 3: Write the docs**, then run `python3 scripts/build_installer.py`.
- [ ] **Step 4: Run** everything:
  - `cd tests && npm run test:core && npm test`
  - `cd mcp && npm test`
  - each `python3 tests/test_*.py`
  - `python3 scripts/build_app.py --check`, `python3 scripts/build_flow_definitions.py --check`, `python3 scripts/build_installer.py --check`
  - `scripts/check_public_safe.sh --tree`

  Expected: all pass.
- [ ] **Step 5: Commit** with the message "Rotation reminders: invented samples, end-to-end test, docs and go-live checklist".

---

## Not in this plan

- **Checking the interval against `RotationTargetDays`** (90 vs 180): the source's due date wins. A mismatch warning can follow once real files show whether it matters.
- **A reminder for each individual Access Admin:** one mail per community, as agreed (R4).
- **Reading the onboarding sheet directly:** no access yet. Its content can go into the Communities table by hand, or be imported as a mapping later.
- **MCP tools for reminders:** one row in `mcp/tools.mjs` once this plan is merged.
- **Real values:** the patterns, the admin entitlement text, the onboarding user ids and the CC mailbox are set in the tool on the work machine. They never go into the repository.

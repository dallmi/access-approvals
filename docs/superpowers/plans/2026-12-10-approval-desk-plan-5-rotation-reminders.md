# Approval Desk — Plan 5: Password-Rotation Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A weekly reminder mail for every social-media account whose password is due within 30 days or overdue. The team sees in the tool who was reminded and when. The plan has two stages:
- **Stage 1** (Tasks 1–5, before ~17 Dec 2026) uses the CyberArk download alone. One mail goes to the team's shared mailbox, grouped by `SAFE`.
- **Stage 2** (Tasks 6–8) adds the AGNES download. One mail goes to each community's PWADM Access Admins, with the shared mailbox in CC.

**Architecture:**
- **Import (UI, `app/src/`):**
  - a **row filter** per source, so a global export brings in only the team's rows;
  - new mappable fields: `safe` in stage 1; `community` and `email` in stage 2.
- **Core (`core/`, pure):**
  - `reminders.js` builds the reminder block of the digest. It groups by safe (stage 1) or community (stage 2), and holds the recipients and a freshness guard.
  - `community.js` (stage 2) links rotation and access items by a key taken from the names (deterministic join), or by a SAFE → community table kept in the tool.
  - Replay learns one flow event, `reminder_sent` (the send log), in stage 1, and two config events, `community_set` and `community_remove`, in stage 2.
- **Flow:** a weekly flow reads the digest and recomputes days left.
  - In mode `team` it sends one mail; in mode `community` it sends one mail per community.
  - It writes a `reminder_sent` event per mail into `events/`.
  - Stage 2 only adds the second branch.

**Tech Stack:** plain JavaScript ES modules (core), the bundled single-file UI (`scripts/build_app.py` → `app/access-approvals.html`), `node --test` for core, Playwright for the UI, Python stdlib for the build scripts and the flow definitions (`scripts/build_flow_definitions.py`).

**Spec:** [`docs/use-cases/social-media-password-rotation.md`](../../use-cases/social-media-password-rotation.md). It covers:
- requirements R1–R8;
- the two column catalogues;
- **With only the two downloads: two stages**;
- *The join that everything depends on*;
- *Changes to the tool*, *Open checks*, *Data minimisation*.

The Approval Desk spec [`../specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md) still governs the replay rules (5.6), storage names (5.8) and the digest (*Reminders*, 5.11).

**Start from:** `main`. Plan 2 is merged (93a6a3b), so `isImporter`, `c.touch`, `metrics.js` and `CORE_ORDER` with `metrics` are there.

**Stage 2 gate:** Michael checks on the real files whether `AccessRightName` contains the safe id (`SM-<id>`) or the CyberArk group names (`CYBERARK_SM-<id>_…`). Stage 2 is built so that either outcome works without code changes: a key pattern on both sides (deterministic), or the SAFE → community table (manual). Start Task 6 only after the stage 1 tasks are merged. It does not have to wait for the check.

## Global Constraints

- **The digest keeps every field it has today** (spec *Reminders*, 5.11). The new data goes into one new key, `rotationReminders`. The weekday reminder flow keeps working unchanged.
- **Storage names do not change** (5.8). New event types only:
  - `reminder_sent` (stage 1): written by the flow. Valid only from a flow account (`settings.flowAccounts`) or in demo mode. It is never a command: `execute` keeps refusing unknown types.
  - `community_set` and `community_remove` (stage 2): configuration, admin-only, in `CONFIG_TYPES` and `CONFIG_COMMANDS`.
- **Core stays pure:** no DOM, no I/O, no clock; time comes in as `now`. Patterns from the settings are compiled in a `try`; an invalid pattern resolves nothing and is reported, never thrown.
- **Requirement values, copied from the spec:**
  - first reminder **30 days** before expiry, then **every 7 days**, still every 7 days while overdue, **stop** once rotated (R3);
  - stage 1 sends to the team's shared mailbox, grouped by `SAFE`;
  - stage 2 sends To all Access Admins of the community, with the shared mailbox in CC (R4);
  - the mail shows the safe (stage 1) or the community (stage 2), the account, the expiry date, and the days left or overdue (R5);
  - no reminder from an import older than **14 days**; a warning goes to the team instead (R6, applied from stage 1 on).
- **R7 in this plan:** CyberArk's own `RotationComplianceStatus`, shown and mailed as is. The tool's own onboarding rule is not built (see *Not in this plan*).
- **Data minimisation:** import only mapped columns. From AGNES: e-mail, name, `AccessRightName`, status, validity. Never person IDs, line manager, OU, hierarchy or owners.
- **Generated files are rebuilt, never edited by hand:**
  - `python3 scripts/build_app.py` after `app/src/`, `core/` or `workflows/`;
  - `python3 scripts/build_flow_definitions.py` after flow changes;
  - `python3 scripts/build_installer.py` after any bundled file.
  - The pre-commit hook refuses outdated builds.
- **Public repository:**
  - invented samples only, `example.com` addresses, no real safe, community or entitlement names;
  - no brand name, no tenant addresses;
  - the shared mailbox is a setting, never a default in code.
- **UI:** existing classes (`.card`, `.kpi`, `.pill`, tables), no new colours.

## Review Focus

1. **The global export changes its columns, and a filter column disappears.**
   - Expected: the import is blocked with "Filter column ‹X› is not in this export". Passing every row would put other teams' accounts into the reminders.
   - Task 1 test `rowfilter: a missing filter column blocks`.
2. **The digest is days older than the Monday run, or the import is stale.**
   - Expected: the flow recomputes days left from `nextDue`. The digest carries every dated account, not only those within 30 days at write time. `freshUntil` holds all mails once the oldest feeding import is 14 days old.
   - Task 2 tests `reminders: accounts beyond the lead time are included` and `reminders: stale import holds the reminders`.
3. **Localised and odd cells in the exports.**
   - `FALSCH`/`WAHR` booleans, `9999-12-31` "no end", leading zeros, empty cells.
   - Expected: the filter treats `false`, `falsch`, `no`, `nein`, `0` and the empty cell as false, and `true`, `wahr`, `yes`, `ja`, `1`, `x` as true. `9999-12-31` counts as not expired. IDs stay text.
   - Task 1 test `rowfilter: localised booleans`; Task 7 test `reminders: far-future validity counts as valid`.
4. **An account without a safe (stage 1), or without a community (stage 2).**
   - Expected: it lands in a group of its own, shown as "No safe" or "No community", and goes to the team. It is never dropped silently.
   - Task 2 test `reminders: accounts without a safe are a group of their own`; Task 7 test `reminders: unassigned accounts go to the team`.
5. **Stage 2: a community without any valid Access Admin.**
   - Possible causes: none imported, all expired, or no e-mail.
   - Expected: the group has `to: []` and `noAdmins: true`, and the flow mails the team instead of nobody.
   - Task 7 test `reminders: community without admins goes to the team`.

---

## Stage 1 — CyberArk download alone

### Task 1: Row filter per source

**Files:**
- Create: `core/rowfilter.js`
- Modify: `app/src/05-ui.js` (`wizSetup`, `wizNormalize`, `wizBlocked`, `renderWizard`, `commitImport`, change handler), `scripts/build_app.py` (`CORE_ORDER`: `rowfilter` after `util`)
- Test: `tests/core/rowfilter.test.mjs` (new), `tests/app.test.js`

**Interfaces:**
- Produces, in `core/rowfilter.js`:
  - `FILTER_OPS = ['equals', 'not', 'prefix', 'contains', 'is-true', 'is-false']`
  - `rowFilterCheck(filter, headers) → { ok: boolean, missing: string[] }`. `missing` holds the filter columns absent from `headers`, compared trimmed.
  - `applyRowFilter(filter, headers, rows) → { kept: rows[], dropped: number, missing: string[] }`. `filter` is `[{ column, op, value }]`, all conditions must hold (AND). An empty or absent filter keeps every row. With `missing` not empty, `kept` is `[]`.
  - Matching compares `norm()` of the cell and of `value`. `is-true` matches `true`, `wahr`, `yes`, `ja`, `1`, `x`; `is-false` matches `false`, `falsch`, `no`, `nein`, `0` and the empty cell.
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
- [ ] **Step 3: Implement** `core/rowfilter.js`.
  - Wire it into `wizNormalize`: filter the data rows before mapping, and return `warn.filtered` and `warn.filterMissing`.
  - Add the wizard step, with `wiz.rowFilter` pre-filled from the saved source.
  - Extend `commitImport`, and add `rowfilter` to `CORE_ORDER`.
- [ ] **Step 4: Write the failing UI test** in `tests/app.test.js`, `import: row filter is applied and remembered`:
  - Import a CSV with a `Team` column and the filter `Team equals Social`.
  - The preview says "2 rows kept, 1 filtered out", and after the import the Rotations tab shows 2 rows.
  - Importing the same file again pre-fills the condition.
- [ ] **Step 5: Run** `python3 scripts/build_app.py && cd tests && npm run test:core && node app.test.js`. Expected: PASS.
- [ ] **Step 6: Commit** with the message "Row filter per source: keep only the team's rows of a global export".

### Task 2: Safe on rotation items and the reminder block in the digest (team mode)

**Files:**
- Create: `core/reminders.js`
- Modify:
  - `app/src/01-util.js`: `KINDS.rotation` gains `['safe', 'Safe', 'text', ['safe', 'vault', 'folder', 'container']]`, appended at the end;
  - `core/util.js` (`DEFAULT_SETTINGS`), `core/digest.js` (the new key);
  - `scripts/build_app.py` (`CORE_ORDER`: `reminders` before `digest`).
- Test: `tests/core/reminders.test.mjs` (new; a `world()` like `metrics.test.mjs`)

**Interfaces:**
- `DEFAULT_SETTINGS` gains:
  - `reminderLeadDays: 30`
  - `reminderMaxImportAgeDays: 14`
  - `reminderTeamMailbox: ''` (comma-separated addresses)
  - `reminderRecipients: 'team'` (`'team'` | `'community'`; stage 2 adds the second)
- Produces, in `core/reminders.js`, `rotationReminders(c, view, now) → RotationReminders`:

```
RotationReminders = {
  mode: 'team' | 'community',          // settings.reminderRecipients; stage 1 always 'team'
  leadDays, maxImportAgeDays,
  teamMailbox: [emails],               // from reminderTeamMailbox, trimmed, empties dropped
  freshUntil: ISO date | null,         // min over feeding sources of (date of latest importedAt + maxImportAgeDays); null if one has no import
  feedingSources: [{ name, kind, lastImport, freshUntil }],   // stage 1: every rotation source
  groups: [{                           // stage 1: one per safe, sorted by safe; the null safe last
    safe: string | null, community: null, to: [], noAdmins: false,
    accounts: [{ key, account, platform, safe, nextDue, daysLeft, status, statusRaw }]   // every rotation item with a due date, sorted by nextDue
  }],
  accounts: [...]                      // the same account objects, flat: groups in order, concatenated (the team-mode flow reads this)
}
```

  `daysLeft` is as of `now`; the flow recomputes it. Accounts **beyond** `leadDays` are included, so a digest written days before the Monday run misses nobody. `status` is the item's `status` as mapped; it carries CyberArk's compliance text when that column is mapped (R7 as far as CyberArk goes).
- `buildDigest` returns everything it returns today plus `rotationReminders: rotationReminders(c, v, now)`.

- [ ] **Step 1: Write the failing tests** in `tests/core/reminders.test.mjs`, with `NOW = 2026-12-14T07:00:00Z` and one rotation source:
  - `reminders: grouped by safe`: accounts in `SM-1-a` (2) and `SM-2-a` (1) give two groups in safe order, each with its accounts sorted by `nextDue`; `accounts` (flat) is the concatenation of the groups' accounts in that order. `mode === 'team'`.
  - `reminders: accounts beyond the lead time are included`: a due date 40 days ahead is in `accounts` with `daysLeft === 40`.
  - `reminders: accounts without a safe are a group of their own`: a record without `safe` lands in the last group, with `safe: null`.
  - `reminders: undated accounts are left out`: a record with neither `nextDue` nor `lastRotated` is in no group.
  - `reminders: stale import holds the reminders`: an import from 2026-11-20 gives `freshUntil === '2026-12-04'`; no import gives `freshUntil === null`.
  - `reminders: team mailbox from the setting`: `'team@example.com, '` gives `['team@example.com']`; the default gives `[]`.
  - `digest keeps its fields`: the keys of `buildDigest(...)` are the previous keys plus `rotationReminders`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement**, add `reminders` to `CORE_ORDER`, and run `python3 scripts/build_app.py`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`. Expected: PASS. If the golden parity test compares item or digest shapes, extend the reduced shape in `tests/golden/reduce.js` by the new keys only, and document it there.
- [ ] **Step 5: Commit** with the message "Reminder block in the digest: rotations by safe, team mailbox, freshness guard".

### Task 3: Weekly rotation-reminder flow (team mode) and the send log

**Files:**
- Modify:
  - `scripts/build_flow_definitions.py`: new `rotation_reminder()`, and `render()` gains `"rotation-reminder"`;
  - `core/replay.js`: the `reminder_sent` case, `c.reminders`, `c.lastReminded`.
- Create: `power-automate/rotation-reminder-flow.md` (manual build table, as in `reminder-flow.md`)
- Regenerate: `power-automate/definitions/rotation-reminder.json`
- Test: `tests/test_flow_definitions.py` (the existing checks now cover the new file, plus the new checks below), `tests/core/reminders.test.mjs`

**Interfaces:**
- **Event** `reminder_sent`, written by the flow into `events/`, with the same file naming as `approval_completed`:

```
{ id, type: 'reminder_sent', at, by: 'Power Automate',
  payload: { kind: 'team' | 'community' | 'no-admins' | 'held', group: string|null, to: [emails], cc: [emails], itemKeys: [keys], reason?: 'stale-import' } }
```

- **Replay:**
  - The event is valid only when its signer is in `settings.flowAccounts` (demo: always). Otherwise it is invalid with reason `not-flow-account`, the same check as `approval_completed`.
  - Valid events append `{ at: t, kind, group, to, cc, itemKeys, eventId }` to `c.reminders`.
  - Valid events set `c.lastReminded[key] = t` for each `itemKeys` entry.
- **Flow** `Approval Desk - weekly rotation reminder`. Trigger: Recurrence, weekly, Monday 08:00, W. Europe Standard Time.
  1. **Read the digest:** get `state/digest.json`, compose `Digest`, compose `Today`, and set `R` = `outputs('Digest')?['rotationReminders']`.
  2. **Condition `Fresh`:** `@and(not(empty(R?['freshUntil'])), lessOrEquals(outputs('Today'), R?['freshUntil']))`.
     - **No:**
       - send one mail to `join(R?['teamMailbox'], ';')` with the subject "Rotation reminders held: exports older than @{R?['maxImportAgeDays']} days" and a table of `feedingSources`;
       - write `reminder_sent` with `kind: 'held'`, `reason: 'stale-import'`, `group: null`, empty lists.
     - **Yes, then condition `Team_mode`** on `@equals(R?['mode'], 'team')`:
       - **Yes:**
         - **Select `All`:** from `R?['accounts']` (already in safe order). Days left are recomputed as in the weekday flow's block A, and the row carries Safe and Status.
         - **Query `Due`:** `Days left` ≤ `R?['leadDays']`. The order stays as in the digest.
         - **If `Due` is not empty:** one mail To `join(R?['teamMailbox'], ';')` with the subject "Password rotations due: @{length(body('Due'))} account(s)" and an HTML table Safe, Account, Platform, Due, Days left (negative = overdue), Status. Then write `kind: 'team'` with `itemKeys` = the keys of `Due`.
       - **No:** empty in stage 1 (Task 7 fills it).
- **Mail copy (fixed):** "These social-media passwords are due within 30 days or overdue. Please make sure they are changed in the vault. This reminder repeats every Monday until each password is rotated." Then the table. Then "Data as of ‹generatedAt›."

- [ ] **Step 1: Write the failing tests:**
  - In `tests/test_flow_definitions.py`:
    - `rotation-reminder.json` exists;
    - its trigger is weekly on Monday only;
    - every `runAfter` target exists in its scope;
    - the held branch and the team branch each have a `CreateFile` into `__FOLDER__/events` whose body has `type` `reminder_sent` and the right `kind`;
    - only the three placeholders occur.
  - In `tests/core/reminders.test.mjs`:
    - `send log: a reminder from the flow account counts`: `flowAccounts: ['flow@example.com']`, a `reminder_sent` signed by the flow account → `c.reminders.length === 1`, and `c.lastReminded[key]` equals its rule time;
    - `send log: a reminder signed by a person is invalid`: signed by Lea → invalid `not-flow-account`, and `c.reminders` stays empty;
    - `send log: execute refuses it`: `execute` with `{ type: 'reminder_sent' }` → `{ error: 'unknown command: reminder_sent' }`.
- [ ] **Step 2: Run** `python3 tests/test_flow_definitions.py` and `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement** the replay case and `rotation_reminder()`, then run `python3 scripts/build_flow_definitions.py`.
  - Write `power-automate/rotation-reminder-flow.md`: the build table, the held branch, the co-owner note, and "add the flow's account to Settings › Workflows › Flow accounts, or the send log is ignored".
- [ ] **Step 4: Run** `python3 tests/test_flow_definitions.py`, `python3 scripts/build_flow_definitions.py --check`, `cd tests && npm run test:core`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Weekly rotation-reminder flow to the team mailbox, with the send log as reminder_sent events".

### Task 4: UI — reminders in the tool (stage 1)

**Files:**
- Modify: `app/src/05-ui.js` (`vRotations` and `ROT_COLS`, `vGeneral`, the activity text, the `vOverview` banner), `app/src/04-model.js` (if a `reminderView()` helper keeps the views tidy)
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js` (demo mode), `tests/identity.test.js` (one stamped case)

**Interfaces:**
- Consumes `rotationReminders`, `c.lastReminded` and `c.reminders` (Tasks 2–3).
- Produces:
  - **Rotations tab:**
    - new columns *Safe* and *Last reminded* (date, or "—");
    - a filter select *Safe*;
    - the CSV export includes both columns.
  - **Settings › General, a card "Rotation reminders"** (admin-only like the other settings). Each field is saved with `settings_set`:
    - *Remind from (days before due)*, default 30;
    - *Hold reminders when an import is older than (days)*, default 14;
    - *Team mailbox*;
    - *Recipients*: a read-only "Team mailbox" line in stage 1.
  - **Overview:** when rotation data exists and `freshUntil` is null or before today, show a `.banner.warn` "Rotation reminders are on hold: import a fresh export (‹sources›)".
  - **Activity:** `reminder_sent` reads:
    - "Reminder sent to the team mailbox (M accounts)";
    - "Reminders held: exports too old".

- [ ] **Step 1: Write the failing UI tests:**
  - `rotations show safe and filter by it` (demo): import a rotation CSV with a safe column. The Safe column shows, and the filter narrows the table.
  - `reminder settings are saved` (demo): set the team mailbox to `team@example.com`. The digest's `rotationReminders.teamMailbox` equals `['team@example.com']`.
  - `held banner` (demo): with a rotation import dated 20 days ago, the Overview shows the hold banner.
  - `send log shows in activity and rotations` (stamped folder, `identity.test.js`): a `reminder_sent` signed by the flow account shows its Activity text, and *Last reminded* is set on the item.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node app.test.js && node identity.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, then rebuild the app and the installer.
- [ ] **Step 4: Run** `cd tests && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "UI: safe and last reminder on rotations, reminder settings, hold banner, send log in activity".

### Task 5: Stage 1 sample, end-to-end check, docs

**Files:**
- Create `samples/sample-vault-rotations.csv`:
  - invented, with the 26 catalogue column names, about 12 rows;
  - rows from three teams, `SAFE`s `SM-101-a`, `SM-101-b`, `SM-102-a`, `SM-103-a` plus non-social safes;
  - one deleted row;
  - due dates spread −10…+60 days around 2026-12-14;
  - mixed `RotationComplianceStatus` values.
- Modify:
  - `docs/use-cases/social-media-password-rotation.md`: status line, and "Stage 1 implemented in Plan 5" with the setting names;
  - a *Go-live checklist (stage 1)* in that file:
    1. the filter values for `Team`, `SAFE` and `Deleted`;
    2. the date format;
    3. the team mailbox;
    4. the flow account in Settings;
    5. who exports weekly, before Monday;
  - `docs/data-model.md`: the event `reminder_sent`, the source field `rowFilter`, the digest key `rotationReminders`;
  - `README.md`: one paragraph, links;
  - `docs/superpowers/plans/README.md`: Plan 5 status.
- Regenerate: `install_access_approvals.py` (the sample is bundled)
- Test: `tests/app.test.js`, `stage 1 end to end with the sample`

- [ ] **Step 1: Write the failing end-to-end test** in demo mode:
  1. Import `sample-vault-rotations.csv` with the filter `Team equals Social Media`, `SAFE prefix SM-`, `Deleted is-false`.
  2. Set the team mailbox.
  3. Read the digest the app writes (the test's folder stand-in) and assert:
     - only `SM-` safes appear;
     - the deleted row is absent;
     - the groups are in safe order;
     - `teamMailbox` is set;
     - `mode === 'team'`;
     - `freshUntil` is the import date + 14 days.
- [ ] **Step 2: Run** `cd tests && node app.test.js`. Expected: FAIL until the sample exists, then PASS.
- [ ] **Step 3: Write the docs**, then run `python3 scripts/build_installer.py`.
- [ ] **Step 4: Run** everything:
  - `cd tests && npm run test:core && npm test`
  - `cd mcp && npm test`
  - each `python3 tests/test_*.py`
  - the three `--check` builds
  - `scripts/check_public_safe.sh --tree`

  Expected: all pass.
- [ ] **Step 5: Commit** with the message "Stage 1 of the rotation reminders: invented sample, end-to-end test, go-live checklist".

**Stage 1 is done here:** merge, install on the work machine, import the CyberArk download, build the flow. This is the first reminder run.

---

## Stage 2 — plus the AGNES download

### Task 6: Community on rotation and access items (join or table)

**Files:**
- Create: `core/community.js`
- Modify:
  - `core/util.js` (`DEFAULT_SETTINGS`);
  - `core/replay.js` (`CONFIG_TYPES`, cases, `c.communities`);
  - `core/execute.js` (`CONFIG_COMMANDS`);
  - `core/access.js` (`deriveAccess` sets `it.community` and `it.communityVia` on rotation and access items);
  - `app/src/01-util.js` (`KINDS`);
  - `scripts/build_app.py` (`CORE_ORDER`: `community` before `access`).
- Test: `tests/core/community.test.mjs` (new)

**Interfaces:**
- New `KINDS` fields, appended at the end:
  - rotation: `['community', 'Community', 'text', ['community', 'businessunit', 'unit']]`;
  - access: `['email', 'E-mail', 'text', ['emailaddress', 'email', 'mail', 'e-mail']]` and `['community', 'Community', 'text', ['community', 'businessunit']]`.
- `DEFAULT_SETTINGS` gains:
  - `communityFromSafe: ''`: a pattern applied to `safe` (rotation);
  - `communityFromAccess: ''`: a pattern applied to `account`, then `accessRole` (access).
  - The pattern's first capture group, or else the whole match, is the **link key**. Both sides must yield the same key for the deterministic join. Example: `^SM-(\d+)` and `SM-(\d+)`.
- Replay:
  - `c.communities = {}`, keyed `norm(match)` → `{ match, community }`;
  - `community_set { match, community }` sets it, `community_remove { match }` deletes it; both replace the object, like aliases.
  - `execute` validates: `match` and `community` are required, and `community_remove` needs `match`.
- Produces, in `core/community.js`:
  - `compilePattern(src) → { re: RegExp|null, error: string|null }`: case-insensitive, cached by source string.
  - `communityOf(c, kind, record) → { community: string|null, via: 'column'|'table'|'pattern'|null }`. Resolution order:
    1. `record.community` (trimmed), via `column`;
    2. `c.communities[norm(record.safe)]` (rotation) or `c.communities[norm(record.account)]` (access), via `table`;
    3. the pattern for the kind, giving the key. It is renamed through `c.communities[norm(key)]` when an entry exists, else the key itself is the community. Via `pattern`.
    4. otherwise `{ community: null, via: null }`.
  - `communityPatternErrors(c) → [{ setting, error }]`.
- This serves both outcomes of the stage-2 check:
  - **deterministic:** set two patterns, no upkeep;
  - **table only:** one `community_set` per safe, and the same community names as `community_set` entries on the AGNES side (by `AccessRightName`).

- [ ] **Step 1: Write the failing tests** in `tests/core/community.test.mjs`, in stamp mode, with Anna as admin and importer:
  - `community: deterministic join by key`: safe `SM-7-x` with `^SM-(\d+)`, and access `AccessRightName` `CYBERARK_SM-7_PWADM` with `SM-(\d+)`. Both items have `community === '7'`, via `pattern`.
  - `community: key renamed by the table`: `community_set {match:'7', community:'Retail'}` → both `Retail`.
  - `community: table by safe and by entitlement name`, without patterns: `community_set {match:'SM-7-x', community:'Retail'}` and `community_set {match:'COMM RETAIL PWADM', community:'Retail'}` → both `Retail`, via `table`.
  - `community: column wins`: `record.community: 'Exec'` beats the table and the pattern.
  - `community: unresolved stays visible`: no column, table or pattern → `it.community === null`, and the item is still listed.
  - `community: invalid pattern`: `communityFromSafe: '(['` → `null` community, and one entry in `communityPatternErrors(c)`. No throw.
  - `community_set is admin-only`: signed by Lea (no admin) → invalid, like the other config events. `execute` without `match` returns `{ error: 'match and community are required' }`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`. Expected: FAIL.
- [ ] **Step 3: Implement**, add `community` to `CORE_ORDER`, and run `python3 scripts/build_app.py`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `cd mcp && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Community on rotation and access items: deterministic key join or SAFE → community table".

### Task 7: Recipients per community, community mode in the digest and the flow

**Files:**
- Modify:
  - `core/reminders.js` (`communityAdmins`, community grouping);
  - `core/util.js` (`DEFAULT_SETTINGS.communityAdminRole: ''`);
  - `scripts/build_flow_definitions.py` (the `Team_mode` *No* branch);
  - `power-automate/rotation-reminder-flow.md`.
- Regenerate: `power-automate/definitions/rotation-reminder.json`
- Test: `tests/core/reminders.test.mjs`, `tests/test_flow_definitions.py`

**Interfaces:**
- `communityAdmins(c, view, community, now) → [{ name, email, expiresAt }]`:
  - taken from `view.access` items with `it.community === community` that are not expired (no `expiresAt`, or `daysLeft >= 0`);
  - when `communityAdminRole` is set, the item must contain it (`norm`) in `accessRole`, else in `account`;
  - `email` = `r.email`, else `r.person` when it contains `@`, else the e-mail of a person in `c.people` whose name equals `r.person`;
  - without an e-mail the entry is dropped; entries are unique by lower-cased e-mail and sorted by e-mail.
- `rotationReminders` with `mode === 'community'`:
  - `groups` are one per community, sorted by name, the null community last;
  - each group has `community`, `safe: null`, `to` = the admins' e-mails, and `noAdmins = to.length === 0`;
  - `feedingSources` also lists every access source with at least one item that has a community.
  - Team mode stays as in Task 2.
- Flow, `Team_mode` *No*: *Apply to each* over `R?['groups']`, concurrency 1:
  - **Select `Accounts`:** days left recomputed.
  - **Query `Due`:** `Days left` ≤ `leadDays`.
  - **If `Due` is not empty:**
    - **`noAdmins` or `community` empty:** mail to `teamMailbox` with the subject "No Access Admin found: @{coalesce(community, 'No community')}"; write `kind: 'no-admins'`.
    - **Otherwise:** mail To `join(to, ';')`, CC `join(teamMailbox, ';')`, with the subject "Password rotation due: @{community} - @{length(body('Due'))} account(s)"; write `kind: 'community'`, `group` = the community.
  - Mail copy as in Task 3, with "of community ‹X›" after "passwords".

- [ ] **Step 1: Write the failing tests:**
  - In `tests/core/reminders.test.mjs`, community mode, with one rotation and one access source and both patterns set:
    - `reminders: admins of the community`: two valid admins of `7` and one of `8` → `to` of `7` holds both, sorted;
    - `reminders: expired entitlement drops out`: an admin with `expiresAt` 2026-12-01 is not in `to`;
    - `reminders: far-future validity counts as valid`: `expiresAt` 9999-12-31 is in `to`;
    - `reminders: admin role filter`: `communityAdminRole: 'PWADM'` keeps `CYBERARK_SM-7_PWADM` and drops `CYBERARK_SM-7_USERS`;
    - `reminders: e-mail from person or people`: the `email` field, then `person` with `@`, then the name in `c.people`; an unknown name gives no entry;
    - `reminders: community without admins goes to the team`: community `9` without access records → `to: []`, `noAdmins: true`;
    - `reminders: unassigned accounts go to the team`: an account without a community is in the last group, with `community: null` and `noAdmins: true`.
  - In `tests/test_flow_definitions.py`: the *Apply to each* has concurrency 1, and its two branches each write `reminder_sent` with `kind` `community` or `no-admins`.
- [ ] **Step 2: Run** `cd tests && npm run test:core`, `python3 tests/test_flow_definitions.py`. Expected: FAIL.
- [ ] **Step 3: Implement**, rebuild the flow definitions and the app, and extend `rotation-reminder-flow.md`.
- [ ] **Step 4: Run** `cd tests && npm run test:core && npm test`, `python3 tests/test_flow_definitions.py`, the `--check` builds. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Reminders per community: Access Admins from the entitlement export, team mailbox in CC".

### Task 8: UI, sample and docs for stage 2

**Files:**
- Modify: `app/src/05-ui.js`
- Create: `samples/sample-entitlements.csv`
  - invented, with the catalogue's column names for the kept fields plus two dropped ones, about 10 rows;
  - PWADM and USERS entitlements for safes 101 and 102 (none for 103), named like `CYBERARK_SM-101_PWADM`;
  - one `Obsolete`, one technical identity, one `9999-12-31`, one expired;
  - addresses `@example.com`.
- Modify docs: the use-case doc (stage 2 implemented; checklist: which outcome of the check, the patterns or the table, `communityAdminRole`), `docs/data-model.md` (`community_set`, `community_remove`, `communityVia`), `docs/superpowers/plans/README.md`
- Regenerate: `app/access-approvals.html`, `install_access_approvals.py`
- Test: `tests/app.test.js`

**Interfaces:**
- **Rotations tab:**
  - columns *Community* ("No community" as a `.pill` when null) and *Access Admins* (the number, with names in a `title`);
  - a filter select *Community*.
- **Settings › General, card "Rotation reminders":**
  - *Recipients* becomes a select: Team mailbox / Each community's Access Admins (`reminderRecipients`);
  - new fields:
    - *Link key from safe (pattern)* and *Link key from entitlement name (pattern)*, each with a live line "e.g. ‹first value› → ‹key›" and an error line from `communityPatternErrors`;
    - *Access Admin entitlement contains*.
- **Settings › General, card "Communities"** that works like the aliases card:
  - add "safe, entitlement name or key → community" with `community_set`, remove with `community_remove`;
  - list the communities in use with their account and admin counts;
  - list the safes without a community (at most 20, then "and N more").
- **Activity:**
  - "Reminder sent for ‹community› to N people (M accounts)";
  - "No Access Admin for ‹community›: sent to the team".

- [ ] **Step 1: Write the failing UI tests** (demo mode):
  - `stage 2 end to end with the samples`:
    1. Import both samples. For the entitlements, the filter is `Status equals Active`, `PersonaType equals Human`, `AccessRightName contains PWADM`.
    2. Set both patterns and `communityAdminRole: 'PWADM'`, and switch Recipients to community.
    3. Assert in the digest:
       - `mode === 'community'`;
       - `101` has two admins;
       - `103` has `noAdmins: true`;
       - no USERS entitlement and no obsolete or technical identity is in any `to`.
  - `communities card maps a safe`: `SM-103-a → Retail` shows `Retail` in that row.
  - `invalid pattern is reported, not fatal`: entering `([` shows the error line, and the page has no uncaught error.
- [ ] **Step 2: Run** `python3 scripts/build_app.py && cd tests && node app.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, rebuild the app and the installer, and write the docs.
- [ ] **Step 4: Run** everything, as in Task 5 Step 4. Expected: all pass.
- [ ] **Step 5: Commit** with the message "Stage 2 of the rotation reminders: communities in the UI, entitlement sample, docs".

---

## Not in this plan

- **The tool's own onboarding rule for R7** (onboarding user ids, onboarding date): stage 1 relies on CyberArk's `RotationComplianceStatus`. Add the rule only if the real files show that status is not enough.
- **Checking the interval against `RotationTargetDays`** (90 vs 180): the source's due date wins.
- **A mail for each individual Access Admin:** one mail per community (R4).
- **The onboarding sheet:** it is not one of the two downloads. If it ever becomes available, its content goes into the Communities table.
- **MCP tools for reminders:** one row in `mcp/tools.mjs` after the merge.
- **Real values:** patterns, entitlement text, the team mailbox and filter values are set in the tool on the work machine. They never go into the repository.

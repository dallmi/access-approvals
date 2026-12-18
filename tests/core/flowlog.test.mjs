// The send log of the reminder flows from the exports folder, read by the tool: runs become reminders of the
// accounts of the tool's own import, test runs only on request and marked. Invented data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { rotationHistory } from '../../core/history.js';
import { applyFlowLog, flowNextReminder, stageDay, flowRunOnOrAfter } from '../../core/flowlog.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const ev = (id, at, type, payload, by = 'Anna Keller') => ({ id, at, type, by, payload });
const base = [ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' })];
const rec = (safe, account, nextDue) => ({ safe, account, platform: 'linkedin.com', nextDue });
const IMPORT = { id: 'i1', sourceId: 'vault', kind: 'rotation', importedAt: '2026-12-17T09:00:00.000Z',
  records: [rec('SM-00345678-OZM', 'Profile One', '2027-01-10'), rec('SM-A_B-OZM', 'Brand', '2026-12-19'), rec('SM-A_B-OZM', 'Later', '2027-01-27')] };
const ONE = 'rot:vault:profile one|linkedin.com', BRAND = 'rot:vault:brand|linkedin.com', LATER = 'rot:vault:later|linkedin.com';
const acct = (safe, account, due) => ({ key: safe + '/Wallet-' + account, due, safe, account });

function world(log, showTests = false) {
  const c = replay(base, bundled, {}, 'demo', [IMPORT]);
  const view = deriveAccess(c, c.imports, new Date('2026-12-21T10:00:00Z'));
  const info = applyFlowLog(c, view, log, showTests);
  return { c, info, hist: rotationHistory(c, view) };
}

const LIVE = [
  { at: '2026-12-21T07:00:05Z', kind: 'reminder', entries: [{ to: 'ann@example.org', cc: 'team@example.org', accounts: [acct('SM-00345678-OZM', 'Profile One', '2027-01-10'), acct('SM-A_B-OZM', 'Brand', '2026-12-19')] }] },
  { at: '2026-12-21T07:00:09Z', kind: 'reminder', entries: [{ to: 'bob@example.org', cc: 'team@example.org', accounts: [acct('SM-00345678-OZM', 'Profile One', '2027-01-10')] }] },
  { at: '2026-12-21T07:00:12Z', kind: 'gaps', entries: [{ to: 'me@example.org', cc: '', accounts: [{ key: 'gap:admin:SM-LOST-OZM/x', due: '' }] }] }
];

test('flow log: each mail becomes a reminder of the accounts it named, the gap mail does not', () => {
  const { c, info, hist } = world({ live: LIVE });
  assert.equal(info.runs, 3);
  assert.equal(info.reminders, 2);
  assert.deepEqual(info.unmatched, []);
  assert.equal(c.lastReminded[ONE], '2026-12-21T07:00:09.000Z');
  const r = hist.get(ONE).at(-1).reminders;
  assert.equal(r.length, 1, 'one run on one day is one reminder');
  assert.deepEqual([r[0].to, r[0].cc, r[0].test], [['ann@example.org', 'bob@example.org'], ['team@example.org'], false]);
  assert.equal(hist.get(LATER).at(-1).reminders.length, 0);
});

test('flow log: entries before script version 4 match by safe when the safe has one account', () => {
  const old = [{ at: '2026-12-18T11:00:00Z', kind: 'reminder', entries: [{ to: 'ann@example.org', cc: '', accounts: [
    { key: 'SM-00345678-OZM/Wallet-Profile One', due: '2027-01-10' }, { key: 'SM-A_B-OZM/Wallet-Brand', due: '2026-12-19' }] }] }];
  const { info, c } = world({ live: old });
  assert.ok(c.lastReminded[ONE]);
  assert.equal(c.lastReminded[BRAND], undefined, 'SM-A_B-OZM has two accounts: no guess');
  assert.deepEqual(info.unmatched, ['SM-A_B-OZM']);
});

test('flow log: test runs only when asked for, then marked as test', () => {
  const tests = [{ at: '2026-12-18T11:00:00Z', kind: 'test', entries: [{ to: 'ann@example.org', cc: 'team@example.org', accounts: [acct('SM-A_B-OZM', 'Later', '2027-01-27')] },
    { to: 'me@example.org', cc: '', accounts: [{ key: 'gap:admin:SM-LOST-OZM/x', due: '' }, { key: 'gap:safe:WECHAT', due: '' }] }] },
    { at: '2026-12-18T11:00:01Z', kind: 'sample', entries: [] }];
  const hidden = world({ test: tests });
  assert.deepEqual([hidden.info.tests, hidden.info.reminders, hidden.c.lastReminded[LATER]], [2, 0, undefined]);
  const shown = world({ test: tests }, true);
  const r = shown.hist.get(LATER).at(-1).reminders;
  assert.deepEqual([r.length, r[0].test, r[0].to], [1, true, ['ann@example.org']]);
  assert.equal(shown.c.lastReminded[LATER], '2026-12-18T11:00:00.000Z');
  assert.deepEqual(shown.info.unmatched, [], 'the gap mail in a test run names gaps, not accounts');
});

test('flow log: an account the tool has not imported is named, a broken log is ignored', () => {
  const log = { live: [{ at: '2026-12-21T07:00:00Z', kind: 'reminder', entries: [{ to: 'x@example.org', cc: '', accounts: [acct('SM-NEW-OZM', 'New', '2027-01-02')] }] }, null, { kind: 'reminder' }] };
  const { info, c } = world(log);
  assert.deepEqual(info.unmatched, ['SM-NEW-OZM / New']);
  assert.equal(c.reminders.length, 0);
  assert.equal(world({ live: 'not a list' }).info.runs, 0);
});

test('flow stages: a day on a weekend moves to the Friday before', () => {
  assert.equal(stageDay('2027-02-10', 7), '2027-02-03');   // Wednesday stays Wednesday
  assert.equal(stageDay('2027-02-14', 7), '2027-02-05');   // Sunday due: Friday before
  assert.equal(stageDay('2027-02-13', 28), '2027-01-15');  // Saturday due: Friday before
  assert.equal(flowRunOnOrAfter('2026-12-19', new Date('2026-12-18T10:00:00Z')), '2026-12-21');   // Saturday: Monday's run
  assert.equal(flowRunOnOrAfter('2026-12-21', new Date('2026-12-21T06:00:00Z')), '2026-12-21');   // before 08:00: today
  assert.equal(flowRunOnOrAfter('2026-12-21', new Date('2026-12-21T09:00:00Z')), '2026-12-22');   // after 08:00: tomorrow
});

test('flow stages: the tool foresees the next mail of the flow', () => {
  const at = '2026-12-21T07:00:05Z', now = new Date('2026-12-21T06:00:00Z');
  const sentRun = { at, kind: 'reminder', stages: [28, 14, 7], entries: [{ to: 'ann@example.org', cc: '', accounts: [
    { ...acct('SM-00345678-OZM', 'Profile One', '2027-01-10'), stage: '28' }, { ...acct('SM-A_B-OZM', 'Brand', '2026-12-19'), stage: 'overdue' }] }] };
  const before = world({ live: [] });
  const item = (c, key, due) => ({ key, due });
  // nothing sent yet: Profile One (due Sun 10 Jan) is at its 4-week stage today
  let nx = flowNextReminder(before.info, item(before.c, ONE, '2027-01-10'), before.hist.get(ONE), now);
  assert.deepEqual([nx.date, nx.stage, nx.label], ['2026-12-21', '28', '4-week reminder']);
  const after = world({ live: [sentRun] });
  assert.deepEqual(after.info.stages, [28, 14, 7]);
  nx = flowNextReminder(after.info, item(after.c, ONE, '2027-01-10'), after.hist.get(ONE), new Date('2026-12-21T09:00:00Z'));
  assert.deepEqual([nx.date, nx.stage], ['2026-12-25', '14']);   // 2 weeks before a Sunday: the Friday before
  nx = flowNextReminder(after.info, item(after.c, BRAND, '2026-12-19'), after.hist.get(BRAND), new Date('2026-12-21T09:00:00Z'));
  assert.deepEqual([nx.date, nx.stage], ['2026-12-28', 'overdue']);   // a week after the last overdue mail
  assert.equal(flowNextReminder(after.info, { key: 'x', due: '' }, [], now), null);
});

test('flow admins: who each account goes to, from the list the flow writes', () => {
  const admins = { asOf: '2026-12-17', at: '2026-12-21', accounts: [
    { safe: 'SM-00345678-OZM', account: 'Profile One', admins: [{ email: 'ANN@example.org', name: 'Ann Lee' }, { email: 'bob@example.org', name: 'Bob' }] },
    { safe: 'SM-A_B-OZM', account: 'Brand', admins: [] },
    { safe: 'SM-NEW-OZM', account: 'Not imported', admins: [{ email: 'x@example.org', name: 'X' }] }] };
  const { info } = world({ admins });
  assert.deepEqual(info.admins[ONE], [{ email: 'ann@example.org', name: 'Ann Lee' }, { email: 'bob@example.org', name: 'Bob' }]);
  assert.deepEqual(info.admins[BRAND], []);
  assert.equal(info.admins[LATER], undefined, 'an account the flow did not list');
  assert.deepEqual([info.adminsAsOf, info.adminsAt, info.runs], ['2026-12-17', '2026-12-21', 0]);
  assert.equal(world({}).info.admins, null, 'no list: the tool falls back to its own recipients');
});

// Password-rotation history: due dates per account across imports, rotations seen, reminders per due date,
// the next weekly run and the audit rows. Demo mode keeps the set-up short: every event and import counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { rotationHistory, nextRun, nextReminder, auditRows, firstRunFor, runOnOrAfter, daysBetween } from '../../core/history.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const ev = (id, at, type, payload, by = 'Anna Keller') => ({ id, at, type, by, payload });
const base = [ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' })];
const imp = (id, importedAt, records) => ({ id, sourceId: 'vault', kind: 'rotation', importedAt, records });
const sent = (id, at, itemKeys, o = {}) => ev(id, at, 'reminder_sent', { kind: 'team', group: null, to: ['team@example.com'], cc: [], itemKeys, ...o }, 'Power Automate');
const K = 'rot:vault:acct|portal';
function world(imports, events = [], now = '2026-12-16T10:00:00.000Z') {
  const c = replay([...base, ...events], bundled, {}, 'demo', imports), NOW = new Date(now);
  const view = deriveAccess(c, c.imports || imports, NOW);
  return { c, view, hist: rotationHistory(c, view), NOW };
}
const rec = (lastRotated, nextDue, account = 'acct') => ({ account, platform: 'Portal', lastRotated, nextDue });

test('history: one import gives one open due date', () => {
  const { hist } = world([imp('i1', '2026-12-01T09:00:00.000Z', [rec('2026-06-20', '2026-12-17')])]);
  const cy = hist.get(K);
  assert.equal(cy.length, 1);
  assert.deepEqual([cy[0].due, cy[0].rotatedOn, cy[0].seenAt, cy[0].reminders.length], ['2026-12-17', null, null, 0]);
});

test('history: a later last-rotation date closes the due date and opens the next', () => {
  const { hist } = world([
    imp('i1', '2026-05-01T09:00:00.000Z', [rec('2025-12-10', '2026-06-08')]),
    imp('i2', '2026-06-02T09:00:00.000Z', [rec('2025-12-10', '2026-06-08')]),
    imp('i3', '2026-06-09T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])
  ]);
  const cy = hist.get(K);
  assert.equal(cy.length, 2);
  assert.deepEqual([cy[0].due, cy[0].rotatedOn, cy[0].seenAt.slice(0, 10)], ['2026-06-08', '2026-06-05', '2026-06-09'], 'rotated on the date the export gives, seen with the import');
  assert.deepEqual([cy[1].due, cy[1].rotatedOn], ['2026-12-02', null]);
});

test('history: without a last-rotation column a later due date counts as a rotation, on the import day', () => {
  const { hist } = world([
    imp('i1', '2026-05-01T09:00:00.000Z', [{ account: 'acct', platform: 'Portal', nextDue: '2026-06-08' }]),
    imp('i2', '2026-06-09T09:00:00.000Z', [{ account: 'acct', platform: 'Portal', nextDue: '2026-12-02' }])
  ]);
  const cy = hist.get(K);
  assert.deepEqual([cy.length, cy[0].rotatedOn], [2, '2026-06-09']);
});

test('history: a corrected due date with the same password is no rotation', () => {
  const { hist } = world([
    imp('i1', '2026-05-01T09:00:00.000Z', [rec('2025-12-10', '2026-06-08')]),
    imp('i2', '2026-05-08T09:00:00.000Z', [rec('2025-12-10', '2026-06-10')])
  ]);
  const cy = hist.get(K);
  assert.deepEqual([cy.length, cy[0].due], [1, '2026-06-10']);
});

test('history: reminders go to the due date that was open when they were sent', () => {
  const { hist } = world([
    imp('i1', '2026-05-01T09:00:00.000Z', [rec('2025-12-10', '2026-06-08')]),
    imp('i2', '2026-06-09T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])
  ], [
    sent('m1', '2026-05-11T07:00:00.000Z', [K]), sent('m2', '2026-05-18T07:00:00.000Z', [K]),
    sent('m3', '2026-11-02T07:00:00.000Z', [K]), sent('t1', '2026-11-03T07:00:00.000Z', [K], { kind: 'test' })
  ]);
  const cy = hist.get(K);
  assert.deepEqual(cy[0].reminders.map(r => r.day), ['2026-05-11', '2026-05-18']);
  assert.deepEqual(cy[1].reminders.map(r => r.day), ['2026-11-02'], 'the test mail is not a reminder');
  assert.deepEqual(cy[0].reminders[0].to, ['team@example.com']);
});

test('history: several mails of one run are one reminder with all recipients', () => {
  const { hist } = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])], [
    sent('m1', '2026-11-02T07:00:00.000Z', [K], { kind: 'person', to: ['lena@example.com'], cc: ['team@example.com'] }),
    sent('m2', '2026-11-02T07:00:10.000Z', [K], { kind: 'person', to: ['tom@example.com'], cc: ['team@example.com'] })
  ]);
  const r = hist.get(K)[0].reminders;
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].to, r[0].cc], [['lena@example.com', 'tom@example.com'], ['team@example.com']]);
});

test('history: a held week is noted on every password inside its lead time', () => {
  const { hist } = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02'), rec('2026-09-01', '2027-02-28', 'far')])], [
    sent('h1', '2026-11-23T07:00:00.000Z', [], { kind: 'held', to: [] })
  ]);
  assert.deepEqual(hist.get(K)[0].held, ['2026-11-23']);
  assert.deepEqual(hist.get('rot:vault:far|portal')[0].held, [], 'not inside the lead time: not concerned');
});

test('runs: weekly on Monday', () => {
  assert.equal(runOnOrAfter('2026-12-14'), '2026-12-14', 'a Monday is its own run');
  assert.equal(runOnOrAfter('2026-12-15'), '2026-12-21');
  assert.equal(firstRunFor('2026-12-17', 30), '2026-11-23', '30 days before is Tue 17 Nov: the first run is Mon 23 Nov, 24 days ahead');
  assert.equal(daysBetween('2026-11-23', '2026-12-17'), 24);
});

test('next run: today on a Monday morning, next week once the run has passed', () => {
  const c = { reminders: [], settings: {} };
  assert.equal(nextRun(c, new Date('2026-12-16T10:00:00')), '2026-12-21');
  assert.equal(nextRun(c, new Date('2026-12-14T07:00:00')), '2026-12-14');
  assert.equal(nextRun(c, new Date('2026-12-14T10:00:00')), '2026-12-21', 'after the hour of the run');
  assert.equal(nextRun({ reminders: [{ at: '2026-12-14T07:00:00.000Z' }], settings: {} }, new Date('2026-12-14T07:30:00')), '2026-12-21', 'a mail was logged today');
});

test('next reminder: the first run inside the lead time, counted, and held when the export will be too old', () => {
  const { c, view, hist, NOW } = world([imp('i1', '2026-12-10T09:00:00.000Z', [rec('2026-06-20', '2026-12-17'), rec('2026-09-01', '2027-02-28', 'far')])], [sent('m1', '2026-12-14T07:00:00.000Z', [K])]);
  const near = view.rotations.find(i => i.key === K), far = view.rotations.find(i => i.key !== K);
  assert.deepEqual(nextReminder(c, near, hist.get(near.key), NOW, '2026-12-24'), { date: '2026-12-21', n: 2, first: false, held: false });
  assert.deepEqual(nextReminder(c, near, hist.get(near.key), NOW, '2026-12-18'), { date: '2026-12-21', n: 2, first: false, held: true }, 'the export is too old by the next run');
  assert.deepEqual(nextReminder(c, far, hist.get(far.key), NOW, '2026-12-24'), { date: '2027-02-01', n: 1, first: true, held: false }, 'not due yet: the first run inside 30 days');
  assert.equal(nextReminder(c, { due: null }, [], NOW, '2026-12-24'), null);
});

test('audit rows: one per due date in the period, with the first reminder and the outcome', () => {
  const { c, view, hist, NOW } = world([
    imp('i1', '2026-09-01T09:00:00.000Z', [rec('2026-04-20', '2026-10-17'), rec('2026-06-20', '2026-12-10', 'open')]),
    imp('i2', '2026-10-12T09:00:00.000Z', [rec('2026-10-09', '2027-04-07'), rec('2026-06-20', '2026-12-10', 'open')])
  ], [
    sent('m1', '2026-09-21T07:00:00.000Z', [K]), sent('m2', '2026-09-28T07:00:00.000Z', [K]), sent('m3', '2026-10-05T07:00:00.000Z', [K]),
    sent('m4', '2026-11-16T07:00:00.000Z', ['rot:vault:open|portal'])
  ]);
  const rows = auditRows(c, view, hist, '2026-10-01', '2026-12-31', NOW);
  assert.deepEqual(rows.map(r => r.key), [K, 'rot:vault:open|portal'], 'earliest due date first; the due date in April 2027 is not in the period');
  assert.deepEqual({ ...rows[0] }, { key: K, cycle: 0, due: '2026-10-17', firstReminder: '2026-09-21', daysBefore: 26, onSchedule: true, reminders: 3, held: 0, level: 1, rotatedOn: '2026-10-09', daysEarly: 8, daysOverdue: null });
  assert.deepEqual([rows[1].onSchedule, rows[1].rotatedOn, rows[1].daysOverdue, rows[1].firstReminder], [true, null, 6, '2026-11-16']);
  assert.equal(auditRows(c, view, hist, '2027-01-01', '2027-03-31', NOW).length, 0, 'a period in the future has no due dates yet');
});

test('audit rows: a first reminder after the first run is not on schedule; an account the tool did not hold yet is not judged', () => {
  const { c, view, hist, NOW } = world([
    imp('i1', '2026-09-01T09:00:00.000Z', [rec('2026-04-20', '2026-10-17')]),
    imp('i2', '2026-11-20T09:00:00.000Z', [rec('2026-04-20', '2026-10-17'), rec('2026-06-01', '2026-11-28', 'late')])
  ], [sent('m1', '2026-09-28T07:00:00.000Z', [K])]);
  const rows = auditRows(c, view, hist, '2026-10-01', '2026-12-31', NOW);
  assert.equal(rows.find(r => r.key === K).onSchedule, false, 'first run was 21 Sep, the first mail went out on 28 Sep');
  assert.equal(rows.find(r => r.key !== K).onSchedule, null, 'first seen after its first run');
});

test('history: an escalation is its own entry with its level, not a reminder', () => {
  const { c, view, hist, NOW } = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])], [
    sent('m1', '2026-12-07T07:00:00.000Z', [K], { kind: 'person', to: ['lena@example.com'], cc: ['team@example.com'] }),
    sent('e1', '2026-12-07T07:30:00.000Z', [K], { kind: 'escalation', level: 2, to: ['marc@example.com'], cc: ['lena@example.com'] }),
    sent('e2', '2026-12-14T07:30:00.000Z', [K], { kind: 'escalation', level: 3, to: ['eva@example.com'], cc: [] })
  ]);
  const cy = hist.get(K)[0];
  assert.equal(cy.reminders.length, 1);
  assert.deepEqual(cy.escalations.map(e => [e.day, e.level, e.to.join()]), [['2026-12-07', 2, 'marc@example.com'], ['2026-12-14', 3, 'eva@example.com']]);
  assert.equal(auditRows(c, view, hist, '2026-10-01', '2026-12-31', NOW)[0].level, 3, 'the audit row names the highest level reached');
});

test('history: a reminder asked for by hand waits as a request, then stands as its own reminder with who asked', () => {
  const ask = ev('q1', '2026-12-08T10:00:00.000Z', 'reminder_requested', { itemKey: K, itemKeys: [K], to: ['lena@example.com'], cc: ['team@example.com'], note: 'Before Friday please' });
  const before = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])], [sent('m1', '2026-12-07T07:00:00.000Z', [K]), ask]);
  const cy = before.hist.get(K)[0];
  assert.deepEqual(cy.requests.map(q => [q.day, q.by, q.note, q.status]), [['2026-12-08', 'Anna Keller', 'Before Friday please', 'valid']]);
  assert.equal(cy.reminders.length, 1, 'not sent yet: no reminder');
  const after = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])], [sent('m1', '2026-12-07T07:00:00.000Z', [K]), ask,
    sent('m2', '2026-12-08T10:03:00.000Z', [K], { kind: 'manual', to: ['lena@example.com'], cc: ['team@example.com'], requestEventId: 'q1' })]);
  const done = after.hist.get(K)[0];
  assert.equal(done.requests.length, 0, 'reported as sent: no open request');
  assert.deepEqual(done.reminders.map(r => [r.day, r.byHand, r.by, r.note]), [['2026-12-07', false, '', ''], ['2026-12-08', true, 'Anna Keller', 'Before Friday please']]);
});

test('history: a hand-sent reminder on the day of the weekly run stays separate from it', () => {
  const ask = ev('q1', '2026-12-07T09:00:00.000Z', 'reminder_requested', { itemKey: K, itemKeys: [K], to: ['lena@example.com'], cc: [] });
  const { hist } = world([imp('i1', '2026-11-01T09:00:00.000Z', [rec('2026-06-05', '2026-12-02')])], [sent('m1', '2026-12-07T07:00:00.000Z', [K]), ask,
    sent('m2', '2026-12-07T09:02:00.000Z', [K], { kind: 'manual', to: ['lena@example.com'], requestEventId: 'q1' })]);
  assert.deepEqual(hist.get(K)[0].reminders.map(r => r.byHand), [false, true]);
});

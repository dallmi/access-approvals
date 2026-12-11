// Reminder block of the digest (plan 5, task 2): rotations grouped by safe, team mailbox, freshness guard.
// Stamp mode: Anna is the bootstrap admin, holds `importer` and signs the configuration and the imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { buildDigest } from '../../core/digest.js';
import { execute } from '../../core/execute.js';
import { rotationReminders } from '../../core/reminders.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-12-14T07:00:00.000Z');
const MAIL = { anna: 'anna.keller@example.com' };
const NAME = { anna: 'Anna Keller' };
const T0 = '2026-01-01T07:00:00.000Z';
const ev = (id, time, type, payload, who = 'anna') => ({ id, at: time, type, by: NAME[who], payload, _file: id + '.json', _who: who });
const base = () => [
  ev('r1', T0, 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  ev('pe1', '2026-01-01T07:30:00.000Z', 'person_upsert', { id: 'p-anna', name: NAME.anna, email: MAIL.anna, roles: ['r-lead', 'importer'] }),
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' })
];
const stampOf = (x, email, created) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created });

function world(records, { importedAt = '2026-12-13T09:00:00.000Z', events = [], signers = {} } = {}) {
  const all = [...base(), ...events];
  const imports = records ? [{ id: 'i1', sourceId: 'vault', kind: 'rotation', importedAt, records, _file: 'i1.json' }] : [];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  all.forEach(e => { stamps[e.id] = stampOf(e, signers[e.id] || MAIL.anna, e.at); });
  imports.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
  const c = replay(all.map(({ _who, ...e }) => e), bundled, stamps, 'stamp', imports);
  return { c, view: deriveAccess(c, c.imports, NOW) };
}
const acc = (account, o = {}) => ({ account, platform: 'Windows', ...o });
const run = (records, o) => { const { c, view } = world(records, o); return rotationReminders(c, view, NOW); };

test('reminders: grouped by safe', () => {
  const r = run([
    acc('svc-b', { safe: 'SM-2-a', nextDue: '2026-12-20' }),
    acc('svc-c', { safe: 'SM-1-a', nextDue: '2026-12-30' }),
    acc('svc-a', { safe: 'SM-1-a', nextDue: '2026-12-18', status: ' Expiring ' })
  ]);
  assert.equal(r.mode, 'team');
  assert.deepEqual(r.groups.map(g => g.safe), ['SM-1-a', 'SM-2-a']);
  assert.deepEqual(r.groups[0].accounts.map(a => a.account), ['svc-a', 'svc-c']);
  assert.deepEqual(r.groups[0], { safe: 'SM-1-a', community: null, to: [], noAdmins: false, accounts: r.groups[0].accounts });
  assert.deepEqual(r.accounts, r.groups.flatMap(g => g.accounts));
  assert.deepEqual(r.accounts.map(a => a.account), ['svc-a', 'svc-c', 'svc-b']);
  const a = r.accounts[0];
  assert.equal(a.nextDue, '2026-12-18');
  assert.equal(a.daysLeft, 4);
  assert.equal(a.status, 'Expiring');
  assert.equal(a.statusRaw, ' Expiring ');
  assert.equal(a.safe, 'SM-1-a');
  assert.equal(a.platform, 'Windows');
  assert.ok(a.key);
});

test('reminders: accounts beyond the lead time are included', () => {
  const r = run([acc('svc-far', { safe: 'SM-1-a', nextDue: '2027-01-23' })]);
  assert.equal(r.accounts.length, 1);
  assert.equal(r.accounts[0].daysLeft, 40);
  assert.equal(r.accounts[0].status, '');
  assert.equal(r.accounts[0].statusRaw, '');
});

test('reminders: accounts without a safe are a group of their own', () => {
  const r = run([acc('svc-x', { nextDue: '2026-12-20' }), acc('svc-a', { safe: 'SM-1-a', nextDue: '2026-12-21' })]);
  assert.deepEqual(r.groups.map(g => g.safe), ['SM-1-a', null]);
  assert.equal(r.accounts[1].safe, null);
});

test('reminders: undated accounts are left out', () => {
  const r = run([acc('svc-none', { safe: 'SM-1-a' }), acc('svc-a', { safe: 'SM-2-a', nextDue: '2026-12-21' })]);
  assert.deepEqual(r.accounts.map(a => a.account), ['svc-a']);
  assert.deepEqual(r.groups.map(g => g.safe), ['SM-2-a']);
});

test('reminders: stale import holds the reminders', () => {
  const r = run([acc('svc-a', { safe: 'SM-1-a', nextDue: '2026-12-21' })], { importedAt: '2026-11-20T09:00:00.000Z' });
  assert.equal(r.freshUntil, '2026-12-04');
  assert.equal(r.maxImportAgeDays, 14);
  assert.equal(r.leadDays, 30);
  assert.deepEqual(r.feedingSources, [{ name: 'Vault', kind: 'rotation', lastImport: '2026-11-20T09:00:00.000Z', freshUntil: '2026-12-04' }]);
  const none = run(null);
  assert.equal(none.freshUntil, null);
  assert.deepEqual(none.feedingSources, [{ name: 'Vault', kind: 'rotation', lastImport: '', freshUntil: null }]);
  assert.deepEqual(none.groups, []);
});

test('reminders: team mailbox from the setting', () => {
  assert.deepEqual(run([]).teamMailbox, []);
  const r = run([], { events: [ev('st1', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'reminderTeamMailbox', value: 'team@example.com, ' })] });
  assert.deepEqual(r.teamMailbox, ['team@example.com']);
});

test('digest keeps its fields', () => {
  const { c, view } = world([acc('svc-a', { safe: 'SM-1-a', nextDue: '2026-12-21' })]);
  const d = buildDigest(c, view, NOW, 'Anna Keller');
  assert.deepEqual(Object.keys(d), ['generatedAt', 'generatedBy', 'settings', 'rotations', 'pendingRequests', 'expiringAccess', 'staleSources', 'teamEmails', 'metrics', 'rotationReminders', 'rotationEscalation']);
  assert.equal(JSON.stringify(d).includes('NaN'), false);
});

// the send log: the flow writes reminder_sent, valid only from a flow account (like approval_completed)
const FLOW = 'flow@example.com';
const LEA = 'lea.frei@example.com';
const sent = (id, time, payload = {}) => ev(id, time, 'reminder_sent', { kind: 'team', group: null, to: ['team@example.com'], cc: [], itemKeys: ['k1', 'k2'], ...payload }, 'anna');
const flowSetting = () => ev('fa', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'flowAccounts', value: [FLOW] });

test('send log: a reminder from the flow account counts', () => {
  const r = sent('rs1', '2026-12-14T06:00:00.000Z');
  const { c } = world([], { events: [flowSetting(), r], signers: { rs1: FLOW } });
  assert.equal(c.reminders.length, 1);
  assert.deepEqual(c.reminders[0], { at: '2026-12-14T06:00:00.000Z', kind: 'team', group: null, to: ['team@example.com'], cc: [], itemKeys: ['k1', 'k2'], eventId: 'rs1', level: null, requestEventId: null });
  assert.equal(c.lastReminded.k1, '2026-12-14T06:00:00.000Z');
  assert.equal(c.lastReminded.k2, '2026-12-14T06:00:00.000Z');
});

test('send log: a test mail does not set lastReminded', () => {
  const r = sent('rs1', '2026-12-14T06:00:00.000Z', { kind: 'test', to: ['me@example.com'] });
  const { c } = world([], { events: [flowSetting(), r], signers: { rs1: FLOW } });
  assert.equal(c.reminders.length, 1);
  assert.equal(c.reminders[0].kind, 'test');
  assert.deepEqual(c.lastReminded, {});
});

test('send log: a reminder signed by a person is invalid', () => {
  const r = sent('rs1', '2026-12-14T06:00:00.000Z');
  const { c } = world([], { events: [flowSetting(), r], signers: { rs1: LEA } });
  assert.deepEqual(c.validity.rs1, { status: 'invalid', reason: 'not-flow-account' });
  assert.deepEqual(c.reminders, []);
  assert.deepEqual(c.lastReminded, {});
});

test('send log: execute refuses it', () => {
  const { c, view } = world([]);
  const out = execute({ cfg: c, view }, { name: 'Anna Keller', email: MAIL.anna }, { type: 'reminder_sent' }, { now: NOW.toISOString(), newId: () => 'x1' });
  assert.deepEqual(out, { error: 'unknown command: reminder_sent' });
});

// F2: an unreadable import time never yields 'NaN-NaN-NaN': that source has no freshness date, the block holds
test('reminders: an unparseable importedAt gives freshUntil null', () => {
  const v = { sources: [{ src: { name: 'Vault', kind: 'rotation' }, latest: { importedAt: 'not a date' } }], rotations: [] };
  const r = rotationReminders({ settings: {} }, v, NOW);
  assert.deepEqual(r.feedingSources, [{ name: 'Vault', kind: 'rotation', lastImport: 'not a date', freshUntil: null }]);
  assert.equal(r.freshUntil, null);
  assert.equal(JSON.stringify(r).includes('NaN'), false);
});

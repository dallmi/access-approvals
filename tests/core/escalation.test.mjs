// Escalation of overdue passwords and reminders by hand: who would be written to, who may ask, what the event carries.
// Demo mode keeps the set-up short (every event counts); the rules for stamped folders are tested where noted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { execute } from '../../core/execute.js';
import { buildDigest } from '../../core/digest.js';
import { rotationEscalation, escalationLevel, lineManagerOf } from '../../core/escalation.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-12-16T10:00:00.000Z');
const ev = (id, at, type, payload, by = 'Anna Keller') => ({ id, at, type, by, payload });
const setting = (id, key, value) => ev(id, '2026-01-02T08:00:00.000Z', 'settings_set', { key, value });
const base = [
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' }),
  ev('s2', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'hr', name: 'HR', kind: 'directory' }),
  ev('p1', '2026-01-01T08:00:00.000Z', 'person_upsert', { id: 'p-anna', name: 'Anna Keller', email: 'anna@example.com', roles: ['admin'] }),
  setting('m1', 'reminderTeamMailbox', 'team@example.com'), setting('m2', 'reminderRecipients', 'person'), setting('m3', 'reminderRule', 'modifier')
];
const HR = [
  { gpn: '100', name: 'Lena Brandt', email: 'lena@example.com', lineManagerGpn: '200' },
  { gpn: '101', name: 'Tom Fischer', email: 'tom@example.com', lineManagerGpn: '200' },
  { gpn: '200', name: 'Marc Weber', email: 'marc@example.com', lineManagerGpn: '300' },
  { gpn: '300', name: 'Eva Lang', email: 'eva@example.com' }
];
const acct = (account, nextDue, lastModifiedBy) => ({ account, platform: 'Portal', nextDue, lastModifiedBy });
const ACCTS = [acct('a-over', '2026-12-10', '100'), acct('b-long', '2026-11-20', '100'), acct('c-tom', '2026-12-01', '101'), acct('d-fine', '2027-02-01', '100'), acct('e-nobody', '2026-11-01', '')];
function world(events = [], accounts = ACCTS) {
  const imports = [{ id: 'i1', sourceId: 'vault', kind: 'rotation', importedAt: '2026-12-15T09:00:00.000Z', records: accounts },
    { id: 'i2', sourceId: 'hr', kind: 'directory', importedAt: '2026-12-01T09:00:00.000Z', records: HR }];
  const c = replay([...base, ...events], bundled, {}, 'demo', imports), view = deriveAccess(c, imports, NOW);
  return { c, view };
}
const ON = [setting('e1', 'reminderEscalation', 'on'), setting('e2', 'reminderHeadOfTeam', 'eva@example.com')];

test('escalation: off by default, and the digest says so without groups', () => {
  const { c, view } = world();
  assert.deepEqual(rotationEscalation(c, view, NOW), { on: false, level3Days: 14, headOfTeam: [], groups: [] });
  assert.deepEqual(buildDigest(c, view, NOW, 'Anna').rotationEscalation.groups, []);
});

test('escalation: the line manager comes from the HR directory', () => {
  const { view } = world();
  assert.deepEqual(lineManagerOf(view, 'LENA@example.com'), { name: 'Marc Weber', email: 'marc@example.com' });
  assert.equal(lineManagerOf(view, 'eva@example.com'), null, 'nobody above');
  assert.equal(lineManagerOf(view, 'stranger@example.com'), null);
});

test('escalation: level 2 per responsible person to the line manager, level 3 to the head of team', () => {
  const { c, view } = world(ON), e = rotationEscalation(c, view, NOW);
  assert.deepEqual(e.groups.map(g => [g.level, g.key, g.maxDaysLeft]), [[2, 'marc@example.com|lena@example.com', -1], [2, 'marc@example.com|tom@example.com', -1], [3, 'head-of-team', -14]]);
  const lena = e.groups[0];
  assert.deepEqual([lena.to, lena.cc, lena.toName, lena.about, lena.kind], [['marc@example.com'], ['lena@example.com', 'team@example.com'], 'Marc Weber', 'Lena Brandt', 'escalation']);
  assert.deepEqual(lena.accounts.map(a => a.account), ['b-long', 'a-over', 'd-fine'], 'all of her accounts, by due date: the flow keeps the overdue ones');
  assert.ok(/Lena Brandt looks after them/.test(lena.intro));
  const head = e.groups[2];
  assert.deepEqual([head.to, head.cc], [['eva@example.com'], ['team@example.com']]);
  assert.equal(head.accounts.length, 5, 'every account with a due date, also the one nobody answers for');
  assert.equal(head.accounts.find(a => a.account === 'a-over').responsible, 'Lena Brandt');
});

test('escalation: team mode has no line-manager level; without a head of team no level 3', () => {
  const team = world([...ON, setting('t1', 'reminderRecipients', 'team')]);
  assert.deepEqual(rotationEscalation(team.c, team.view, NOW).groups.map(g => g.level), [3]);
  const noHead = world([setting('e1', 'reminderEscalation', 'on')]);
  assert.deepEqual(rotationEscalation(noHead.c, noHead.view, NOW).groups.map(g => g.level), [2, 2]);
});

test('escalation: with the test address every mail goes there only', () => {
  const { c, view } = world([...ON, setting('x1', 'reminderTestRecipient', 'me@example.com')]);
  const g = rotationEscalation(c, view, NOW).groups;
  assert.ok(g.every(x => x.kind === 'test' && x.to.length === 1 && x.to[0] === 'me@example.com' && x.cc.length === 0 && x.subjectPrefix === '[TEST] '));
  assert.equal(g[0].wouldGoTo, 'marc@example.com · cc lena@example.com, team@example.com');
});

test('escalation level of a mail: 1 until overdue, 2 with a manager, 3 from the set number of days', () => {
  const { c } = world(ON);
  assert.deepEqual([escalationLevel(c, 0, true), escalationLevel(c, 1, true), escalationLevel(c, 13, true), escalationLevel(c, 14, true), escalationLevel(c, 5, false), escalationLevel(c, 20, false)], [1, 2, 2, 3, 1, 3]);
  assert.equal(escalationLevel(world().c, 20, true), 1, 'switched off');
});

// ---- reminders by hand
const actor = { id: 'p-anna', name: 'Anna Keller', email: 'anna@example.com', kind: 'person' };
const K = 'rot:vault:a-over|portal';
const run = (w, cmd, who = actor) => execute({ cfg: w.c, view: w.view }, who, { type: 'remind_now', itemKey: K, ...cmd }, { now: '2026-12-16T10:00:00.000Z', newId: () => 'q1' });
const NOW_ON = [setting('n1', 'reminderSendNow', 'on')];

test('send now: switched off until the team switches it on', () => {
  assert.match(run(world(), { to: ['lena@example.com'] }).error, /switched off/);
});

test('send now: the event carries what the flow needs', () => {
  const r = run(world(NOW_ON), { to: ['Lena@example.com', 'lena@example.com'], cc: ['team@example.com', 'lena@example.com'], note: '  Before Friday please ' });
  assert.equal(r.events.length, 1);
  const e = r.events[0];
  assert.deepEqual([e.type, e.by], ['reminder_requested', 'Anna Keller']);
  assert.deepEqual(e.payload, { itemKey: K, itemKeys: [K], to: ['lena@example.com'], cc: ['team@example.com'], note: 'Before Friday please', test: false, wouldGoTo: '', requestedBy: 'Anna Keller',
    accounts: [{ key: K, account: 'a-over', platform: 'Portal', safe: null, nextDue: '2026-12-10', status: '' }] });
});

test('send now: needs a recipient, valid addresses, a rotation account with a due date, and a person', () => {
  const w = world(NOW_ON);
  assert.match(run(w, { to: [] }).error, /choose who gets/);
  assert.match(run(w, { to: ['not-an-address'] }).error, /e-mail address/);
  assert.match(run(w, { to: ['lena@example.com'] }, { ...actor, kind: 'agent' }).error, /only people/);
  assert.match(execute({ cfg: w.c, view: w.view }, actor, { type: 'remind_now', itemKey: 'nope', to: ['lena@example.com'] }, { now: '2026-12-16T10:00:00.000Z', newId: () => 'q' }).error, /unknown item/);
});

test('send now: with the test address the mail goes there only and says where it would have gone', () => {
  const p = run(world([...NOW_ON, setting('x1', 'reminderTestRecipient', 'me@example.com')]), { to: ['lena@example.com'], cc: ['team@example.com'] }).events[0].payload;
  assert.deepEqual([p.to, p.cc, p.test, p.wouldGoTo], [['me@example.com'], [], true, 'lena@example.com · cc team@example.com']);
});

test('send now: the request and its send report are kept; replay records who asked', () => {
  const ask = ev('q1', '2026-12-16T10:00:00.000Z', 'reminder_requested', { itemKey: K, itemKeys: [K], to: ['lena@example.com'], cc: [], note: 'x' });
  const done = ev('m1', '2026-12-16T10:03:00.000Z', 'reminder_sent', { kind: 'manual', to: ['lena@example.com'], cc: [], itemKeys: [K], requestEventId: 'q1' }, 'Power Automate');
  const { c } = world([ask, done]);
  assert.deepEqual(c.reminderRequests.map(q => [q.eventId, q.by, q.status, q.note]), [['q1', 'Anna Keller', 'valid', 'x']]);
  assert.deepEqual([c.reminders[0].kind, c.reminders[0].requestEventId, c.lastReminded[K]], ['manual', 'q1', '2026-12-16T10:03:00.000Z']);
});

test('settings: the new keys are checked', () => {
  const w = world(), set = (key, value) => execute({ cfg: w.c, view: w.view }, actor, { type: 'settings_set', key, value }, { now: '2026-12-16T10:00:00.000Z', newId: () => 'x' });
  assert.match(set('reminderHeadOfTeam', 'eva').error, /e-mail address/);
  assert.match(set('reminderEscalation', 'yes').error, /on or off/);
  assert.match(set('reminderLevel3Days', 0).error, /at least 1 day/);
  assert.ok(!set('reminderHeadOfTeam', 'eva@example.com').error && !set('reminderEscalation', 'on').error && !set('reminderSendNow', 'on').error && !set('reminderLevel3Days', 10).error && !set('reminderHeadOfTeam', '').error);
});

// In a stamped folder the sign-in decides: only an admin or an Importer may ask for a reminder by hand.
test('send now (stamp mode): a request from somebody without Admin or Importer does not count', () => {
  const sev = (id, at, type, payload, by) => ({ id, at, type, by, payload, _file: id + '.json' });
  const events = [
    sev('pa', '2026-01-01T07:30:00.000Z', 'person_upsert', { id: 'p-anna', name: 'Anna Keller', email: 'anna@example.com', roles: [] }, 'Anna Keller'),
    sev('pl', '2026-01-01T07:31:00.000Z', 'person_upsert', { id: 'p-lea', name: 'Lea Brunner', email: 'lea@example.com', roles: [] }, 'Anna Keller'),
    sev('ps', '2026-01-01T07:32:00.000Z', 'person_upsert', { id: 'p-sara', name: 'Sara Rossi', email: 'sara@example.com', roles: ['importer'] }, 'Anna Keller'),
    sev('qa', '2026-12-16T10:00:00.000Z', 'reminder_requested', { itemKeys: ['k'], to: ['x@example.com'] }, 'Anna Keller'),
    sev('ql', '2026-12-16T10:01:00.000Z', 'reminder_requested', { itemKeys: ['k'], to: ['x@example.com'] }, 'Lea Brunner'),
    sev('qs', '2026-12-16T10:02:00.000Z', 'reminder_requested', { itemKeys: ['k'], to: ['x@example.com'] }, 'Sara Rossi'),
    sev('qp', '2026-12-16T10:03:00.000Z', 'reminder_requested', { itemKeys: ['k'], to: ['x@example.com'] }, 'Sara Rossi')
  ];
  const signer = { qa: 'anna@example.com', ql: 'lea@example.com', qs: 'sara@example.com' };
  const stamps = { _bootstrap: { admins: ['anna@example.com'] } };
  events.forEach(e => { if (e.id === 'qp') return; const m = signer[e.id] || 'anna@example.com'; stamps[e.id] = { eventId: e.id, fileName: e._file, createdBy: m, modifiedBy: m, created: e.at, modified: e.at, versionLabel: '1.0', stampedAt: e.at }; });
  const c = replay(events, bundled, stamps, 'stamp', []);
  assert.deepEqual(c.reminderRequests.map(q => [q.eventId, q.status]), [['qa', 'valid'], ['ql', 'invalid'], ['qs', 'valid'], ['qp', 'pending']]);
  assert.equal(c.validity.ql.reason, 'not-allowed');
});

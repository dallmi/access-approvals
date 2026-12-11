// Source kind `recipient` (reminder recipient lists): rows of the latest import, no item semantics.
// Stamp mode: Anna is the bootstrap admin, holds `importer` and signs the configuration and the imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { normEmail, roleOf } from '../../core/util.js';
import { resolveRecipients, listRecipientsFor, pickerPeople, searchPeople } from '../../core/recipients.js';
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
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' }),
  ev('s2', '2026-01-01T08:01:00.000Z', 'source_upsert', { id: 'list', name: 'Recipients', kind: 'recipient' }),
  ev('s3', '2026-01-01T08:02:00.000Z', 'source_upsert', { id: 'hr', name: 'HR', kind: 'directory' })
];
const stampOf = (x, email, created) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created });

// imports: [{ id, sourceId, kind, importedAt, records }]
function world(imports, extra = [], signers = {}) {
  const all = [...base(), ...extra];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  all.forEach(e => { stamps[e.id] = stampOf(e, signers[e.id] || MAIL.anna, e.at); });
  const files = imports.map(i => ({ ...i, _file: i.id + '.json' }));
  files.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
  const c = replay(all.map(({ _who, ...e }) => e), bundled, stamps, 'stamp', files);
  return { c, view: deriveAccess(c, c.imports, NOW) };
}
const list = (id, importedAt, records) => ({ id, sourceId: 'list', kind: 'recipient', importedAt, records });
const vault = records => ({ id: 'v1', sourceId: 'vault', kind: 'rotation', importedAt: '2026-12-13T09:00:00.000Z', records });

test('recipients: rows of the latest import only', () => {
  const { view } = world([
    list('l1', '2026-12-01T09:00:00.000Z', [{ account: 'old', email: 'old@example.com' }]),
    list('l2', '2026-12-10T09:00:00.000Z', [{ account: 'new', email: ' new@example.com ', person: 'Nia Roth', role: 'To' }])
  ]);
  assert.equal(view.recipients.length, 1);
  const r = view.recipients[0];
  assert.equal(r.account, 'new');
  assert.equal(r.email, 'new@example.com');
  assert.equal(r.person, 'Nia Roth');
  assert.equal(r.sourceId, 'list');
  assert.equal(r.accountKey, 'new|');
  assert.ok(r.key.startsWith('rcp:list:'));
});

test('recipients: rows without a valid e-mail are dropped unless they name a person', () => {
  const { view } = world([list('l1', '2026-12-10T09:00:00.000Z', [
    { account: 'a', email: 'nobody' }, { account: 'b' }, { account: 'c', email: 'x@y', person: ' Team Brand ' }, { account: 'd', email: ' d@example.com ' }
  ])]);
  assert.deepEqual(view.recipients.map(r => r.account), ['c', 'd']);
  assert.deepEqual(view.recipients.map(r => r.email), ['', 'd@example.com']);
  assert.equal(view.recipients[0].person, 'Team Brand');
});

test('recipients: role normalised', () => {
  const rows = ['cc', 'Copy', 'Kopie', '', 'to', 'x'].map((role, i) => ({ account: 'a' + i, email: `p${i}@example.com`, role }));
  const { view } = world([list('l1', '2026-12-10T09:00:00.000Z', rows)]);
  assert.deepEqual(view.recipients.map(r => r.role), ['CC', 'CC', 'CC', 'To', 'To', 'To']);
  assert.equal(roleOf(' CC '), 'CC');
  assert.equal(roleOf(undefined), 'To');
  assert.equal(normEmail('  Max@example.com '), 'max@example.com');
});

test('recipients: not an item', () => {
  const rot = [{ account: 'svc-a', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20' }];
  const without = world([vault(rot)]).view;
  const { view } = world([vault(rot), list('l1', '2026-12-10T09:00:00.000Z', [{ account: 'svc-a', platform: 'Windows', safe: 'S1', email: 'a@example.com' }])]);
  assert.equal(view.recipients.length, 1);
  assert.equal(view.recipients[0].accountKey, 'svc-a|windows');
  assert.ok(![...view.byKey.keys()].some(k => k.startsWith('rcp:')));
  assert.equal(view.rotations.length, without.rotations.length);
  assert.equal(view.access.length, without.access.length);
  assert.equal(view.requests.length, without.requests.length);
  assert.equal(view.byKey.size, without.byKey.size);
});

// ---- resolving recipients (Task 2)
const L = '2026-12-10T09:00:00.000Z';
const rot = (o = {}) => vault([{ account: 'svc-a', platform: 'Windows', safe: 'S1', sourceRef: 'APP-1-100200', nextDue: '2026-12-20', ...o }]);
const row = (o) => ({ email: 'x@example.com', ...o });
const itemOf = view => view.rotations[0];
const setEv = (id, accountKey, to, label = 'svc-a') => ev(id, '2026-12-11T08:00:00.000Z', 'recipients_set', { accountKey, to, label });
const mails = a => a.map(x => x.email);

test('recipients: account rows beat safe rows', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' }), row({ safe: 'S1', email: 'c@example.com' })])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.deepEqual(mails(r.to), ['b@example.com']);
  assert.equal(r.via, 'list');
});

test('recipients: sourceRef rows beat account rows', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' }), row({ sourceRef: ' app-1-100200 ', email: 'a@example.com' })])]);
  assert.deepEqual(mails(resolveRecipients(c, view, itemOf(view)).to), ['a@example.com']);
});

test('recipients: a platform narrows an account row', () => {
  const { c, view } = world([rot({ account: 'handle', platform: 'instagram.com' }), list('l1', L, [
    row({ account: 'handle', platform: 'x.com', email: 'x@example.com' }),
    row({ account: 'handle', platform: 'instagram.com', email: 'i@example.com' })])]);
  assert.deepEqual(mails(resolveRecipients(c, view, itemOf(view)).to), ['i@example.com']);
  const w = world([rot({ account: 'handle', platform: 'instagram.com' }), list('l1', L, [row({ account: 'handle', platform: 'x.com', email: 'x@example.com' })])]);
  assert.equal(resolveRecipients(w.c, w.view, itemOf(w.view)).via, 'none');
  const n = world([rot({ account: 'handle', platform: 'instagram.com' }), list('l1', L, [row({ account: 'handle', email: 'any@example.com' })])]);
  assert.deepEqual(mails(resolveRecipients(n.c, n.view, itemOf(n.view)).to), ['any@example.com']);
});

test('recipients: e-mails match regardless of case and spaces', () => {
  const upper = 'anna.keller'.toUpperCase() + '@example.com ';
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: upper, person: 'Anna K' }), row({ account: 'svc-a', email: 'anna.keller@example.com' })])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.deepEqual(mails(r.to), ['anna.keller@example.com']);
  assert.equal(r.to[0].name, 'Anna K');
});

test('recipients: CC-only match counts as nobody', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'cc@example.com', role: 'CC' })])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'none');
  assert.deepEqual(r.to, []);
});

test('recipients: hand-set wins and keeps list CC', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' }), row({ account: 'svc-a', email: 'e@example.com', role: 'CC' })])],
    [setEv('h1', 'svc-a|windows', [{ name: 'Dora', email: ' D@example.com ' }])]);
  assert.equal(c.recipientOverrides['svc-a|windows'].to[0].email, 'd@example.com');
  const r = resolveRecipients(c, view, itemOf(view));
  assert.deepEqual(mails(r.to), ['d@example.com']);
  assert.deepEqual(mails(r.cc), ['e@example.com']);
  assert.equal(r.via, 'hand');
  assert.equal(r.setBy, NAME.anna);
  assert.equal(r.setAt, '2026-12-11T08:00:00.000Z');
});

test('recipients: hand-set survives a new list import', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' })]), list('l2', '2026-12-12T09:00:00.000Z', [row({ account: 'other', email: 'o@example.com' })])],
    [setEv('h1', 'svc-a|windows', [{ name: 'Dora', email: 'd@example.com' }])]);
  assert.deepEqual(mails(resolveRecipients(c, view, itemOf(view)).to), ['d@example.com']);
});

test('recipients: hand-set to nobody goes to the team', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' })])], [setEv('h1', 'svc-a|windows', [])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'hand');
  assert.deepEqual(r.to, []);
});

test('recipients: reset returns to the list', () => {
  const { c, view } = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' })])],
    [setEv('h1', 'svc-a|windows', [{ email: 'd@example.com' }]), ev('h2', '2026-12-11T09:00:00.000Z', 'recipients_reset', { accountKey: 'svc-a|windows' })]);
  assert.equal(c.recipientOverrides['svc-a|windows'], undefined);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'list');
  assert.deepEqual(mails(listRecipientsFor(c, view, itemOf(view)).to), ['b@example.com']);
});

test('recipients: only admins set recipients', () => {
  const { c, view } = world([rot()], [setEv('h1', 'svc-a|windows', [{ email: 'd@example.com' }])], { h1: 'mallory@example.com' });
  assert.deepEqual(c.validity.h1, { status: 'invalid', reason: 'not-admin' });
  assert.equal(c.recipientOverrides['svc-a|windows'], undefined);
  const r = execute({ cfg: c, view }, { kind: 'person', name: 'Mallory', email: 'mallory@example.com' }, { type: 'recipients_set', accountKey: 'k', to: [] }, { now: '2026-12-11T10:00:00.000Z', newId: () => 'n1' });
  assert.ok(r.error);
  const ok = execute({ cfg: c, view }, { kind: 'person', name: NAME.anna, email: MAIL.anna }, { type: 'recipients_reset', accountKey: 'k' }, { now: '2026-12-11T10:00:00.000Z', newId: () => 'n2' });
  assert.equal(ok.events[0].type, 'recipients_reset');
});

// one address followed or wrapped by a separator: never "one e-mail address"
const SEPARATED = ['me@example.com;anna.keller', 'me@example.com,anna', 'me@example.com;', '<me@example.com>'];
test('settings: the test address must be one e-mail address', () => {
  const { c, view } = world([rot()]);
  const run = value => execute({ cfg: c, view }, { kind: 'person', name: NAME.anna, email: MAIL.anna }, { type: 'settings_set', key: 'reminderTestRecipient', value }, { now: '2026-12-11T10:00:00.000Z', newId: () => 'n1' });
  ['a@example.com;b@example.com', 'a@example.com, b@example.com', 'michael@', 'nobody', ...SEPARATED].forEach(v => assert.equal(run(v).error, 'the test address must be one e-mail address', v));
  assert.ok(run('me@example.com').events);
  assert.ok(run("o'brien@example.com").events);
  assert.ok(run("'me@example.com'").error);
  assert.ok(run('').events);
});

test('recipients: execute validates entries', () => {
  const { c, view } = world([rot()]);
  const run = cmd => execute({ cfg: c, view }, { kind: 'person', name: NAME.anna, email: MAIL.anna }, cmd, { now: '2026-12-11T10:00:00.000Z', newId: () => 'n1' });
  assert.equal(run({ type: 'recipients_set', accountKey: 'k', to: [{ email: 'x' }] }).error, 'each recipient needs an e-mail address or a group');
  assert.equal(run({ type: 'recipients_set', accountKey: 'k', to: 'x' }).error, 'each recipient needs an e-mail address or a group');
  assert.ok(run({ type: 'recipients_set', accountKey: 'k', to: [{ group: 'g1' }, { email: 'a@example.com' }] }).events);
  assert.ok(run({ type: 'recipients_reset' }).error);
  assert.ok(run({ type: 'recipients_set', to: [] }).error);
});

// ---- digest mode `person`, test switch, coverage (Task 3) ----
const setting = (id, key, value) => ev(id, '2026-12-11T07:00:00.000Z', 'settings_set', { key, value });
const PERSON = setting('sp', 'reminderRecipients', 'person');
const TEAM = setting('st', 'reminderTeamMailbox', 'team@example.com');
const rem = (imports, extra = []) => { const { c, view } = world(imports, extra); return rotationReminders(c, view, NOW); };
const two = [
  { account: 'svc-1', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20' },
  { account: 'svc-2', platform: 'Windows', safe: 'S1', nextDue: '2026-12-18' },
  { account: 'svc-3', platform: 'Windows', safe: 'S2', nextDue: '2026-12-19' },
  { account: 'svc-4', platform: 'Windows', safe: 'S3', nextDue: '2026-12-21' }
];
const rcp = [
  row({ account: 'svc-1', email: 'b@example.com', person: 'Bea Roth' }),
  row({ account: 'svc-2', email: 'b@example.com', person: 'Bea Roth' }),
  row({ account: 'svc-3', email: 'c@example.com', person: 'Cem Frei' })
];

test('reminders: one mail per person across accounts', () => {
  const r = rem([vault(two), list('l1', L, rcp)], [PERSON, TEAM]);
  assert.equal(r.mode, 'person');
  assert.deepEqual(r.groups.map(g => g.key), ['b@example.com', 'c@example.com', '__none__']);
  assert.deepEqual(r.groups.map(g => g.accounts.length), [2, 1, 1]);
  assert.deepEqual(r.groups[0].accounts.map(a => a.account), ['svc-2', 'svc-1']);
  assert.equal(r.groups[0].toName, 'Bea Roth');
  assert.deepEqual(r.groups[0].to, ['b@example.com']);
  assert.equal(r.groups[0].kind, 'person');
  assert.equal(r.groups[0].noRecipient, false);
  assert.equal(r.groups[0].subjectPrefix, '');
  assert.equal(r.groups[0].wouldGoTo, '');
  assert.deepEqual(r.accounts, r.groups.flatMap(g => g.accounts));
  assert.deepEqual(r.accounts[0].to, ['Bea Roth']);
  assert.equal(r.accounts[0].via, 'list');
});

test('reminders: an account with two people is in both groups, with alsoTo', () => {
  const r = rem([vault([two[0]]), list('l1', L, [row({ account: 'svc-1', email: 'b@example.com', person: 'Bea Roth' }), row({ account: 'svc-1', email: 'c@example.com' })])], [PERSON, TEAM]);
  assert.deepEqual(r.groups.map(g => g.key), ['b@example.com', 'c@example.com']);
  assert.deepEqual(r.groups[0].accounts[0].alsoTo, ['c@example.com']);
  assert.deepEqual(r.groups[1].accounts[0].alsoTo, ['Bea Roth']);
  assert.equal(r.groups[1].toName, 'c@example.com');
});

test('reminders: unassigned accounts go to the team group', () => {
  const r = rem([vault(two), list('l1', L, rcp)], [PERSON, TEAM]);
  const g = r.groups[2];
  assert.equal(g.key, '__none__');
  assert.equal(g.noRecipient, true);
  assert.equal(g.kind, 'no-recipient');
  assert.equal(g.toName, '');
  assert.deepEqual(g.to, ['team@example.com']);
  assert.deepEqual(g.cc, []);
  assert.deepEqual(g.accounts.map(a => a.account), ['svc-4']);
  assert.deepEqual(g.accounts[0].to, []);
  assert.equal(g.accounts[0].via, 'none');
  // without a team mailbox the digest's team e-mails stand in
  assert.deepEqual(rem([vault([two[3]])], [PERSON]).groups[0].to, [MAIL.anna]);
});

test('reminders: list CC joins the team mailbox in cc, and the To address is never in cc', () => {
  const r = rem([vault([two[0]]), list('l1', L, [
    row({ account: 'svc-1', email: 'b@example.com' }), row({ account: 'svc-1', email: 'E@example.com', role: 'CC' }),
    row({ account: 'svc-1', email: 'b@example.com', role: 'CC' }), row({ account: 'svc-1', email: 'team@example.com', role: 'CC' })])], [PERSON, TEAM]);
  assert.deepEqual(r.groups[0].cc, ['team@example.com', 'e@example.com']);
});

test('reminders: test switch redirects every group', () => {
  const r = rem([vault(two), list('l1', L, [...rcp, row({ account: 'svc-1', email: 'e@example.com', role: 'CC' })])], [PERSON, TEAM, setting('sx', 'reminderTestRecipient', 'me@example.com')]);
  assert.equal(r.test, true);
  assert.equal(r.testRecipient, 'me@example.com');
  assert.equal(r.groups.length, 3);
  r.groups.forEach(g => { assert.deepEqual(g.to, ['me@example.com']); assert.deepEqual(g.cc, []); assert.equal(g.kind, 'test'); assert.equal(g.subjectPrefix, '[TEST] '); });
  assert.equal(r.groups[0].wouldGoTo, 'b@example.com · cc team@example.com, e@example.com');
  assert.equal(r.groups[1].wouldGoTo, 'c@example.com · cc team@example.com');
  assert.equal(r.groups[2].wouldGoTo, 'team@example.com');
  assert.deepEqual(r.team, { to: ['me@example.com'], cc: [], subjectPrefix: '[TEST] ', wouldGoTo: 'team@example.com' });
});

test('reminders: a malformed test address still keeps real people out', () => {
  const r = rem([vault(two), list('l1', L, rcp)], [PERSON, TEAM, setting('sx', 'reminderTestRecipient', 'michael@')]);
  assert.equal(r.test, true);
  assert.equal(r.testRecipient, 'michael@');
  r.groups.forEach(g => { assert.deepEqual(g.to, []); assert.deepEqual(g.cc, []); });
  assert.deepEqual(r.team.to, []);
  assert.ok(!JSON.stringify(r.groups.map(g => [g.to, g.cc])).includes('example.com'));
});

test('reminders: a test value with several addresses mails nobody', () => {
  ['a@example.com;b@example.com', 'a@example.com, b@example.com', ...SEPARATED].forEach(v => {
    const r = rem([vault(two), list('l1', L, rcp)], [PERSON, TEAM, setting('sx', 'reminderTestRecipient', v)]);
    assert.equal(r.test, true);
    assert.equal(r.testRecipient, v);
    assert.deepEqual(r.team.to, []);
    assert.ok(r.groups.length > 0);
    r.groups.forEach(g => { assert.deepEqual(g.to, []); assert.deepEqual(g.cc, []); });
    const t = rem([vault(two)], [TEAM, setting('sx', 'reminderTestRecipient', v)]);
    assert.deepEqual(t.team.to, []);
  });
});

test('reminders: no-recipient accounts carry an empty alsoTo', () => {
  const r = rem([vault(two), list('l1', L, rcp)], [PERSON, TEAM]);
  const g = r.groups.find(x => x.noRecipient);
  assert.ok(g && g.accounts.length > 0);
  g.accounts.forEach(a => assert.deepEqual(a.alsoTo, []));
});

test('reminders: team mode unchanged', () => {
  const r = rem([vault(two), list('l1', L, rcp)], [TEAM]);
  assert.equal(r.mode, 'team');
  assert.deepEqual(r.groups.map(g => g.safe), ['S1', 'S2', 'S3']);
  r.groups.forEach(g => { assert.equal(g.community, null); assert.deepEqual(g.to, []); assert.equal(g.noAdmins, false); });
  assert.deepEqual(r.team, { to: ['team@example.com'], cc: [], subjectPrefix: '', wouldGoTo: '' });
  assert.equal(r.test, false);
  assert.equal(r.testRecipient, null);
  const t = rem([vault(two)], [TEAM, setting('sx', 'reminderTestRecipient', 'me@example.com')]);
  assert.deepEqual(t.team, { to: ['me@example.com'], cc: [], subjectPrefix: '[TEST] ', wouldGoTo: 'team@example.com' });
  assert.deepEqual(t.groups.map(g => g.safe), ['S1', 'S2', 'S3']);
});

test('reminders: coverage counts the levels', () => {
  const r = rem([vault(two), list('l1', L, [row({ account: 'svc-1', email: 'b@example.com' }), row({ account: 'svc-2', email: 'b@example.com' })])],
    [setEv('h1', 'svc-3|windows', [{ email: 'd@example.com' }], 'svc-3'), setEv('h2', 'svc-4|windows', [], 'svc-4')]);
  assert.deepEqual(r.coverage, { accounts: 4, byHand: 1, byList: 2, byRule: 0, none: 1 });
});

test('reminders: defaults of the new settings', () => {
  const { c } = world([vault(two)]);
  assert.equal(c.settings.reminderTestRecipient, '');
  assert.equal(c.settings.reminderRule, 'off');
  assert.equal(c.settings.reminderRecipients, 'team');
});

// ---- rule level (Task 6) ----
const hr = records => ({ id: 'hr1', sourceId: 'hr', kind: 'directory', importedAt: '2026-12-12T09:00:00.000Z', records });
const NIA = { gpn: '123456', name: 'Nia Roth', email: 'nia.roth@example.com' };
const OTTO = { gpn: '12345678', name: 'Otto Frei', email: 'otto.frei@example.com' };
const RULE = v => setting('sr' + v, 'reminderRule', v);
const one = o => [{ account: 'svc-1', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20', ...o }];
const resolve = (rule, recs, extraImports = [], extra = []) => {
  const { c, view } = world([vault(recs), hr([NIA, OTTO]), ...extraImports], [...(rule ? [RULE(rule)] : []), ...extra]);
  return resolveRecipients(c, view, view.rotations[0]);
};

test('rule: off by default', () => {
  const r = resolve(null, one({ lastModifiedBy: '00123456' }));
  assert.equal(r.via, 'none');
  assert.deepEqual(r.to, []);
});

test('rule: last modifier', () => {
  const r = resolve('modifier', one({ lastModifiedBy: '00123456' }));
  assert.equal(r.via, 'rule');
  assert.equal(r.rule, 'modifier');
  assert.deepEqual(r.to, [{ name: 'Nia Roth', email: 'nia.roth@example.com' }]);
});

test('rule: owner from the object name', () => {
  const r = resolve('owner', one({ sourceRef: 'PasswordWallet-linkedin.com-12345678' }));
  assert.equal(r.rule, 'owner');
  assert.deepEqual(r.to, [{ name: 'Otto Frei', email: 'otto.frei@example.com' }]);
  assert.equal(resolve('owner', one({ sourceRef: 'PasswordWallet-linkedin.com-corp_brand' })).via, 'none');
  assert.equal(resolve('owner', one({ sourceRef: 'PasswordWallet_linkedin_12345678' })).to.length, 1);
  assert.equal(resolve('owner', one({ sourceRef: 'PasswordWallet-linkedin.com-12345' })).via, 'none'); // fewer than six digits
});

test('rule: both, modifier first, de-duplicated', () => {
  const r = resolve('both', one({ lastModifiedBy: '123456', sourceRef: 'PW-x-12345678' }));
  assert.equal(r.rule, 'modifier');
  assert.deepEqual(r.to.map(p => p.email), ['nia.roth@example.com', 'otto.frei@example.com']);
  const same = resolve('both', one({ lastModifiedBy: '12345678', sourceRef: 'PW-x-12345678' }));
  assert.deepEqual(same.to.map(p => p.email), ['otto.frei@example.com']);
  const onlyOwner = resolve('both', one({ lastModifiedBy: 'svc-onboard', sourceRef: 'PW-x-12345678' }));
  assert.equal(onlyOwner.rule, 'owner');
  assert.equal(onlyOwner.to.length, 1);
});

test('rule: a technical modifier reaches nobody', () => {
  assert.equal(resolve('modifier', one({ lastModifiedBy: 'svc-onboard' })).via, 'none');
  assert.equal(resolve('modifier', one({ lastModifiedBy: 'PACLI_x' })).via, 'none');
  assert.equal(resolve('modifier', one({ lastModifiedBy: '99999999' })).via, 'none'); // not in the directory
});

test('rule: the list beats the rule', () => {
  const r = resolve('modifier', one({ lastModifiedBy: '123456' }), [list('l1', L, [row({ account: 'svc-1', email: 'b@example.com', person: 'Bea Roth' })])]);
  assert.equal(r.via, 'list');
  assert.deepEqual(r.to.map(p => p.email), ['b@example.com']);
});

test('reminders: coverage counts rule hits', () => {
  const recs = [
    { account: 'svc-1', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20', lastModifiedBy: '123456' },
    { account: 'svc-2', platform: 'Windows', safe: 'S1', nextDue: '2026-12-18', lastModifiedBy: 'svc-onboard' },
    { account: 'svc-3', platform: 'Windows', safe: 'S2', nextDue: '2026-12-19', lastModifiedBy: '12345678' }
  ];
  const r = rem([vault(recs), hr([NIA, OTTO])], [RULE('modifier')]);
  assert.deepEqual(r.coverage, { accounts: 3, byHand: 0, byList: 0, byRule: 2, none: 1 });
});

// ---- people picker (Task 7) ----
const dirRows = [
  { gpn: '0001001', name: 'Dora Frey', email: 'Dora@example.com', rank: 'Director', division: 'Operations' },
  { gpn: '2002', name: 'Bea Roth', email: 'bea@example.com', rank: 'VP', division: 'Risk' },
  { gpn: '3003', name: 'Ben Aebi', email: 'ben@example.com', rank: 'AVP', division: 'Risk' }
];
const hrImport = () => ({ id: 'd1', sourceId: 'hr', kind: 'directory', importedAt: '2026-12-10T09:00:00.000Z', records: dirRows });

test('picker: one entry per e-mail, directory name wins', () => {
  const { c, view } = world([hrImport(), list('l1', '2026-12-11T09:00:00.000Z', [
    row({ account: 'a', email: 'DORA@example.com', person: 'D. Frey' }), row({ account: 'x', email: 'nia@example.com', person: 'Nia' }), row({ account: 'y', email: 'nia@example.com', person: 'Nia Lang' }), row({ account: 'z', email: 'nia@example.com', person: 'Nia Lang' })])]);
  const all = pickerPeople(c, view);
  assert.equal(all.filter(e => e.email === 'dora@example.com').length, 1);
  assert.equal(all.find(e => e.email === 'dora@example.com').name, 'Dora Frey');
  assert.equal(all.find(e => e.email === 'dora@example.com').from, 'directory');
  assert.equal(all.find(e => e.email === 'nia@example.com').name, 'Nia Lang');
  assert.equal(all.find(e => e.email === 'nia@example.com').from, 'list');
  assert.ok(all.find(e => e.email === MAIL.anna && e.from === 'person'));
  assert.equal(pickerPeople(c, view), all);
  assert.deepEqual(all.map(e => e.from).filter((f, i, a) => a.indexOf(f) === i), ['directory', 'list', 'person']);
});

test('picker: list count', () => {
  const { c, view } = world([list('l1', '2026-12-11T09:00:00.000Z', [
    row({ account: 'a', email: 'n@example.com', person: 'Nia' }), row({ account: 'b', email: 'n@example.com', person: 'Nia' }), row({ account: 'b', email: 'n@example.com', role: 'CC' })])]);
  assert.equal(pickerPeople(c, view).find(e => e.email === 'n@example.com').count, 2);
});

test('picker: search needs two characters and puts name-prefix matches first', () => {
  const { c, view } = world([hrImport()]);
  const all = pickerPeople(c, view);
  assert.deepEqual(searchPeople(all, 'b'), []);
  assert.deepEqual(searchPeople(all, 'BE').map(e => e.name), ['Bea Roth', 'Ben Aebi']);
  // 'ro' is inside "Bea Roth" and "Dora Frey" has no 'ro'; a prefix match beats an earlier alphabetical substring match
  const mixed = [{ name: 'Abe Rossi', email: 'a@example.com' }, { name: 'Rosa Bern', email: 'r@example.com' }];
  assert.deepEqual(searchPeople(mixed, 'ro').map(e => e.name), ['Rosa Bern', 'Abe Rossi']);
  assert.equal(searchPeople(all, 'example').length, 4);
  assert.equal(searchPeople(all, 'example', 2).length, 2);
});

test('picker: search by GPN', () => {
  const { c, view } = world([hrImport()]);
  assert.deepEqual(searchPeople(pickerPeople(c, view), '2002').map(e => e.name), ['Bea Roth']);
});

// ---- groups (Task 8) ----
const grp = (id, name, members, extra = {}) => ({ id, name, description: '', members, ...extra });
const gEv = (id, g, who = 'anna', time = '2026-12-11T07:30:00.000Z') => ev(id, time, 'group_upsert', g, who);
const team = grp('brand', 'Team Brand Channels', [{ name: 'Mia Hofer', email: ' MIA@example.com ' }, { name: 'Tom Weber', email: 'tom@example.com' }]);
const ANNA = { kind: 'person', name: NAME.anna, email: MAIL.anna };
const exec = (c, view, cmd, actor = ANNA) => execute({ cfg: c, view }, actor, cmd, { now: '2026-12-11T10:00:00.000Z', newId: () => 'n1' });

test('groups: a hand-set group expands to its members', () => {
  const { c, view } = world([rot()], [gEv('g1', team), setEv('h1', 'svc-a|windows', [{ group: 'brand' }])]);
  assert.deepEqual(Object.keys(c.groups), ['brand']);
  assert.equal(c.groups.brand.members[0].email, 'mia@example.com');
  assert.equal(c.groups.brand.by, NAME.anna);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'hand');
  assert.deepEqual(mails(r.to), ['mia@example.com', 'tom@example.com']);
  assert.deepEqual(r.groups, [{ id: 'brand', name: 'Team Brand Channels' }]);
});

test('groups: a member reached directly and via a group gets one entry', () => {
  const { c, view } = world([rot()], [gEv('g1', team), setEv('h1', 'svc-a|windows', [{ name: 'Mia direct', email: 'mia@example.com' }, { group: 'brand' }, { group: 'brand' }])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.deepEqual(mails(r.to), ['mia@example.com', 'tom@example.com']);
  assert.equal(r.to[0].name, 'Mia direct');
  assert.equal(r.groups.length, 1);
});

test('groups: a member change applies to every account at the next digest', () => {
  const two = vault([{ account: 'svc-1', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20' }, { account: 'svc-2', platform: 'Windows', safe: 'S1', nextDue: '2026-12-21' }]);
  const sets = [setEv('h1', 'svc-1|windows', [{ group: 'brand' }], 'svc-1'), setEv('h2', 'svc-2|windows', [{ group: 'brand' }], 'svc-2')];
  const before = world([two], [PERSON, TEAM, gEv('g1', team), ...sets]);
  assert.deepEqual(rotationReminders(before.c, before.view, NOW).groups.map(g => g.to).filter(Boolean).flat(), ['mia@example.com', 'tom@example.com']);
  const after = world([two], [PERSON, TEAM, gEv('g1', team), gEv('g2', { ...team, members: [{ name: 'Ben Aebi', email: 'ben@example.com' }] }, 'anna', '2026-12-11T09:00:00.000Z'), ...sets]);
  const digest = rotationReminders(after.c, after.view, NOW);
  assert.deepEqual(digest.groups.map(g => g.to).filter(Boolean).flat(), ['ben@example.com']);
  assert.equal(digest.groups.find(g => g.to === 'ben@example.com' || (g.to || [])[0] === 'ben@example.com').accounts.length, 2);
});

test('groups: a list row naming a group expands', () => {
  const { c, view } = world([rot(), list('l1', L, [{ account: 'svc-a', person: 'team brand channels', role: 'To' }, row({ account: 'svc-a', email: 'e@example.com', role: 'CC' })])], [gEv('g1', team)]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'list');
  assert.deepEqual(mails(r.to), ['mia@example.com', 'tom@example.com']);
  assert.deepEqual(mails(r.cc), ['e@example.com']);
  assert.deepEqual(r.groups.map(g => g.id), ['brand']);
  // a row whose person is not a group name resolves nobody
  const w = world([rot(), list('l1', L, [{ account: 'svc-a', person: 'Somebody', role: 'To' }])], [gEv('g1', team)]);
  assert.equal(resolveRecipients(w.c, w.view, itemOf(w.view)).via, 'none');
});

test('groups: a missing group falls back to the team', () => {
  const { c, view } = world([rot()], [setEv('h1', 'svc-a|windows', [{ group: 'gone' }])]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'none');
  assert.deepEqual(r.to, []);
  // the next level takes over when it has somebody
  const w = world([rot(), list('l1', L, [row({ account: 'svc-a', email: 'b@example.com' })])], [setEv('h1', 'svc-a|windows', [{ group: 'gone' }])]);
  assert.equal(resolveRecipients(w.c, w.view, itemOf(w.view)).via, 'list');
  // an empty group counts as nobody too
  const e = world([rot()], [gEv('g1', grp('brand', 'Brand', [])), setEv('h1', 'svc-a|windows', [{ group: 'brand' }])]);
  assert.equal(resolveRecipients(e.c, e.view, itemOf(e.view)).via, 'none');
});

test('groups: removal refused while in use', () => {
  const { c, view } = world([rot()], [gEv('g1', team), setEv('h1', 'svc-a|windows', [{ group: 'brand' }])]);
  assert.equal(exec(c, view, { type: 'group_remove', id: 'brand' }).error, 'group is used by: svc-a');
  // two offline admins: the set and the remove race; replay marks the remove invalid and keeps the group
  const raced = world([rot()], [gEv('g1', team), setEv('h1', 'svc-a|windows', [{ group: 'brand' }]), ev('g2', '2026-12-11T09:00:00.000Z', 'group_remove', { id: 'brand' })]);
  assert.deepEqual(raced.c.validity.g2, { status: 'invalid', reason: 'group-in-use' });
  assert.ok(raced.c.groups.brand);
  // unused: removed
  const free = world([rot()], [gEv('g1', team), ev('g2', '2026-12-11T09:00:00.000Z', 'group_remove', { id: 'brand' })]);
  assert.deepEqual(free.c.groups, {});
  assert.equal(exec(free.c, free.view, { type: 'group_remove', id: 'brand' }).events[0].type, 'group_remove');
});

test('groups: execute validates the group', () => {
  const { c, view } = world([rot()], [gEv('g1', team)]);
  const up = o => exec(c, view, { type: 'group_upsert', ...team, ...o });
  assert.ok(up({}).events);
  assert.ok(up({ id: 'Bad Id' }).error);
  assert.ok(up({ id: '' }).error);
  assert.ok(up({ name: '  ' }).error);
  assert.equal(up({ members: [{ name: 'X', email: 'x' }] }).error, 'each member needs an e-mail address');
  assert.ok(up({ members: [] }).events);
});

test('groups: names unique', () => {
  const { c, view } = world([rot()], [gEv('g1', team)]);
  assert.equal(exec(c, view, { type: 'group_upsert', ...team, id: 'other', name: ' team brand CHANNELS ' }).error, 'a group with this name exists');
  assert.ok(exec(c, view, { type: 'group_upsert', ...team, id: 'brand', name: 'Team Brand Channels' }).events);
  assert.ok(exec(c, view, { type: 'group_upsert', ...team, id: 'other', name: 'Another' }).events);
});

test('groups: only admins', () => {
  const { c, view } = world([rot()], [gEv('g1', team, 'mallory')], { g1: 'mallory@example.com' });
  assert.deepEqual(c.validity.g1, { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(c.groups, {});
  const mallory = { kind: 'person', name: 'Mallory', email: 'mallory@example.com' };
  assert.equal(exec(c, view, { type: 'group_upsert', ...team }, mallory).error, 'only admins may change the configuration');
  assert.equal(exec(c, view, { type: 'group_remove', id: 'brand' }, mallory).error, 'only admins may change the configuration');
  assert.equal(exec(c, view, { type: 'group_upsert', ...team }, { kind: 'agent', name: 'bot' }).error.length > 0, true);
});

test('groups: picker lists groups first', () => {
  const { c, view } = world([hrImport()], [gEv('g1', grp('brand', 'Ben Brand Team', [{ name: 'A', email: 'a@example.com' }, { name: 'B', email: 'b@example.com' }]))]);
  const all = pickerPeople(c, view);
  const g = all.find(e => e.group);
  assert.deepEqual(g, { group: 'brand', name: 'Ben Brand Team', count: 2, from: 'group' });
  assert.deepEqual(searchPeople(all, 'be').map(e => e.name), ['Ben Brand Team', 'Bea Roth', 'Ben Aebi']);
  assert.deepEqual(searchPeople(all, 'brand').map(e => e.name), ['Ben Brand Team']);
});

test('recipients: a row without e-mail that names no group does not shadow a broader level', () => {
  const rows = [{ account: 'svc-a', platform: 'Windows', person: 'Typo Person', role: 'To' }, row({ safe: 'S1', email: 'safe@example.com' })];
  const { c, view } = world([rot(), list('l1', L, rows)], [gEv('g1', team)]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'list');
  assert.deepEqual(mails(r.to), ['safe@example.com']);
  // the same row naming a group does hold its level
  const w = world([rot(), list('l1', L, [{ ...rows[0], person: 'Team Brand Channels' }, rows[1]])], [gEv('g1', team)]);
  assert.deepEqual(mails(resolveRecipients(w.c, w.view, itemOf(w.view)).to), ['mia@example.com', 'tom@example.com']);
});

test('recipients: a CC row without e-mail naming a group does not hold its level', () => {
  // the account-level CC row names a group but has no e-mail: it must not shadow the safe-level To row
  const rows = [{ account: 'svc-a', platform: 'Windows', person: 'Team Brand Channels', role: 'CC' }, row({ safe: 'S1', email: 'safe@example.com' })];
  const { c, view } = world([rot(), list('l1', L, rows)], [gEv('g1', team)]);
  const r = resolveRecipients(c, view, itemOf(view));
  assert.equal(r.via, 'list');
  assert.deepEqual(mails(r.to), ['safe@example.com']);
});

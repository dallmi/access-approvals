// Admin rights on replay (Task 7): configuration counts only from a verified admin at its rule time.
// TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { isAdmin } from '../../core/rules.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-10T12:00:00Z');
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', jon: 'jon.meier@example.com', paul: 'paul.huber@example.com', flow: 'flow@example.com' };

// `signer` = who the stamp says created the file; created defaults to `at`
const ev = (id, at, type, payload, signer, by = 'Someone') => ({ id, at, type, by, payload, _file: id + '.json', signer });
const stampOf = (e, email, created = e.at, o = {}) => ({ eventId: e.id, fileName: e._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, ...o });
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const person = (id, name, roles, at, signer = 'anna', extra = {}) => ev('p-' + id + '-' + at.slice(11, 16).replace(':', ''), at, 'person_upsert', { id, name, email: MAIL[id], roles, ...extra }, signer);
const init = (signer = 'anna', at = T(7)) => ev('ws', at, 'workspace_initialized', {}, signer);
const setup = () => [
  init(),
  person('anna', 'Anna Keller', ['r-lead'], T(8, 1)),
  ev('r1', T(8), 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }, 'anna'),
  person('marc', 'Marc Weber', ['r-lead'], T(8, 10)), person('lea', 'Lea Brunner', [], T(8, 11)),
  person('jon', 'Jon Meier', ['r-lead'], T(8, 12)), person('paul', 'Paul Huber', [], T(8, 13)),
  ev('s1', T(8, 20), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' }, 'anna')
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Paul Huber', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
const IMPORTS = [{ id: 'i1', sourceId: 'portal', kind: 'request', importedAt: T(9), records: [rec()] }];

// every event is stamped by its `signer` unless listed in `unstamped`; `stamps` overrides single stamps
function run(events, { stamps = {}, mode = 'stamp', imports = IMPORTS, unstamped = [], base = setup() } = {}) {
  const all = [...base, ...events];
  const st = {};
  all.forEach(e => { if (e.signer && !unstamped.includes(e.id)) st[e.id] = stampOf(e, MAIL[e.signer] || e.signer); });
  Object.assign(st, stamps);
  const state = replay(all, bundled, st, mode, imports);
  return { state, item: deriveAccess(state, imports, NOW).byKey.get(KEY), stamps: st, all };
}
const role = (id, at, signer, extra = {}) => ev(id, at, 'role_upsert', { id: 'r-' + id, name: 'Role ' + id, requestTypes: ['*'], platforms: ['*'], ...extra }, signer);

test('the built-in admin role is always present', () => {
  const { state } = run([]);
  assert.equal(state.roles.admin.name, 'Admin');
  assert.equal(replay([], bundled, {}, 'demo').roles.admin.name, 'Admin');
});

test('bootstrap: the verified signer of workspace_initialized is the first admin, also for their later person record', () => {
  const { state } = run([]);
  assert.deepEqual(state.validity.ws, { status: 'valid' });
  assert.equal(state.admin.email, MAIL.anna);
  assert.equal(state.admin.via, 'workspace_initialized');
  assert.ok(state.people.anna.roles.includes('admin'));
  assert.equal(isAdmin(state, 'anna', T(12)), true);
  assert.equal(isAdmin(state, 'jon', T(12)), false);
  // the role_upsert before Anna's own record was applied: the e-mail is admin before the record exists
  assert.deepEqual(state.validity.r1, { status: 'valid' });
  assert.ok(state.roles['r-lead']);
});

test('a non-admin role_upsert is invalid/not-admin and ignored; the admin\'s is valid and applied', () => {
  const { state } = run([role('x', T(10), 'jon'), role('y', T(10, 1), 'anna')]);
  assert.deepEqual(state.validity.x, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.roles['r-x'], undefined);
  assert.ok(state.invalid.some(i => i.eventId === 'x' && i.reason === 'not-admin'));
  assert.deepEqual(state.validity.y, { status: 'valid' });
  assert.ok(state.roles['r-y']);
});

test('every configuration type from a non-admin is ignored', () => {
  const evs = [
    ev('c1', T(10), 'settings_set', { key: 'warnDays', value: 99 }, 'jon'),
    ev('c2', T(10, 1), 'workflow_upsert', { ...bundled[0], name: 'Hijacked' }, 'jon'),
    ev('c3', T(10, 2), 'source_upsert', { id: 'evil', name: 'Evil', kind: 'request' }, 'jon'),
    ev('c4', T(10, 3), 'source_remove', { id: 'portal' }, 'jon'),
    ev('c5', T(10, 4), 'person_remove', { id: 'marc' }, 'jon'),
    ev('c6', T(10, 5), 'role_remove', { id: 'r-lead' }, 'jon'),
    ev('c7', T(10, 6), 'alias_set', { alias: 'x', canonical: '@y' }, 'jon'),
    ev('c8', T(10, 7), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.jon, roles: ['admin'] }, 'jon')
  ];
  const { state } = run(evs);
  evs.forEach(e => assert.deepEqual(state.validity[e.id], { status: 'invalid', reason: 'not-admin' }, e.type));
  assert.equal(state.settings.warnDays, 7);
  assert.equal(state.workflows['access-approvals'].current.name, bundled[0].name);
  assert.ok(state.sources.portal && !state.sources.evil);
  assert.ok(state.people.marc && state.roles['r-lead']);
  assert.deepEqual(state.aliases, {});
  assert.equal(isAdmin(state, 'jon', T(12)), false);
});

test('removing admin from the last admin: invalid/last-admin, nothing changes', () => {
  const drop = person('anna', 'Anna Keller', ['r-lead'], T(10));
  const gone = ev('rm', T(10, 1), 'person_remove', { id: 'anna' }, 'anna');
  const { state } = run([drop, gone]);
  assert.deepEqual(state.validity[drop.id], { status: 'invalid', reason: 'last-admin' });
  assert.deepEqual(state.validity.rm, { status: 'invalid', reason: 'last-admin' });
  assert.ok(state.people.anna.roles.includes('admin'));
  assert.equal(isAdmin(state, 'anna', T(12)), true);
});

test('the admin role cannot be removed or redefined', () => {
  const { state } = run([ev('rr', T(10), 'role_remove', { id: 'admin' }, 'anna'), ev('ru', T(10, 1), 'role_upsert', { id: 'admin', name: 'Boss', requestTypes: ['*'], platforms: ['*'] }, 'anna')]);
  assert.deepEqual(state.validity.rr, { status: 'invalid', reason: 'built-in' });
  assert.deepEqual(state.validity.ru, { status: 'invalid', reason: 'built-in' });
  assert.equal(state.roles.admin.name, 'Admin');
  assert.deepEqual(state.roles.admin.grants, []);
});

test('with a second admin, the first may step down', () => {
  const grant = person('marc', 'Marc Weber', ['r-lead', 'admin'], T(10));
  const drop = person('anna', 'Anna Keller', ['r-lead'], T(10, 5));
  const { state } = run([grant, drop]);
  assert.deepEqual(state.validity[drop.id], { status: 'valid' });
  assert.equal(isAdmin(state, 'anna', T(12)), false);
  assert.equal(isAdmin(state, 'marc', T(12)), true);
  // and Anna's configuration after that no longer counts
  const after = run([grant, drop, role('z', T(11), 'anna')]);
  assert.deepEqual(after.state.validity.z, { status: 'invalid', reason: 'not-admin' });
});

test('judged at stamp time: an earlier `at` than the admin grant, stamped after it, is valid', () => {
  const grant = person('jon', 'Jon Meier', ['r-lead', 'admin'], T(10));
  const early = role('e', T(9, 30), 'jon');                   // claims 09:30, before the grant at 10:00
  const late = run([grant, early], { stamps: { e: stampOf(early, MAIL.jon, T(10, 30)) } });
  assert.deepEqual(late.state.validity.e, { status: 'valid' });
  assert.ok(late.state.roles['r-e']);
  const before = run([grant, early], { stamps: { e: stampOf(early, MAIL.jon, T(9, 30)) } });
  assert.deepEqual(before.state.validity.e, { status: 'invalid', reason: 'not-admin' });
  // and the reverse: a backdated `at` before the admin was revoked does not help once the stamp is later
  const revoke = person('jon', 'Jon Meier', ['r-lead'], T(11));
  const back = role('b', T(10, 30), 'jon');
  const r = run([grant, revoke, back], { stamps: { b: stampOf(back, MAIL.jon, T(11, 30)) } });
  assert.deepEqual(r.state.validity.b, { status: 'invalid', reason: 'not-admin' });
});

test('bootstrap fallback (author mode): without workspace_initialized the signer of the earliest person_upsert is admin', () => {
  const base = setup().filter(e => e.id !== 'ws').map(e => ({ ...e, account: MAIL[e.signer] }));
  const { state } = run([{ ...role('x', T(10), 'jon'), account: MAIL.jon }], { base, mode: 'author' });
  assert.equal(state.admin.email, MAIL.anna);
  assert.equal(state.admin.via, 'first-person');
  assert.deepEqual(state.validity.r1, { status: 'valid' });   // before the first person_upsert: legacy logs count from the start
  assert.ok(state.people.anna.roles.includes('admin'));
  assert.deepEqual(state.validity.x, { status: 'invalid', reason: 'not-admin' });
});

test('author mode: a workspace_initialized written later by a member does not take over a legacy log', () => {
  const base = setup().filter(e => e.id !== 'ws').map(e => ({ ...e, account: MAIL[e.signer] }));
  const { state } = run([{ ...init('jon', T(10)), account: MAIL.jon }, { ...role('x', T(10, 5), 'jon'), account: MAIL.jon }], { base, mode: 'author' });
  assert.equal(state.admin.email, MAIL.anna);
  assert.deepEqual(state.validity.ws, { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(state.validity.x, { status: 'invalid', reason: 'not-admin' });
});

test('a tampered first workspace_initialized leaves the workspace without admin (fails closed)', () => {
  const ws = init();
  const { state } = run([], { stamps: { ws: stampOf(ws, MAIL.anna, ws.at, { versionLabel: '2.0' }) } });
  assert.equal(state.admin.email, null);
  assert.deepEqual(state.validity.ws, { status: 'tampered' });
  assert.equal(state.people.anna, undefined);
});

test('stamp mode without any workspace_initialized: no admin, no configuration applied', () => {
  const { state } = run([], { base: setup().filter(e => e.id !== 'ws') });
  assert.equal(state.admin.email, null);
  assert.equal(state.people.anna, undefined);
  assert.deepEqual(state.validity.r1, { status: 'invalid', reason: 'not-admin' });
});

test('initialiser\'s workspace_initialized unstamped + a member\'s stamped one: no admin, member\'s configuration not applied', () => {
  const jonInit = init('jon', T(7, 30)); jonInit.id = 'ws-j'; jonInit._file = 'ws-j.json';
  const fa = ev('fa', T(10), 'settings_set', { key: 'flowAccounts', value: [MAIL.jon] }, 'jon');
  const jonSelf = ev('pj', T(10, 1), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.jon, roles: ['admin'] }, 'jon');
  const pending = run([jonInit, fa, jonSelf], { unstamped: ['ws'] });
  assert.equal(pending.state.admin.email, null);
  assert.equal(pending.state.admin.via, 'pending');
  assert.deepEqual(pending.state.validity.fa, { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(pending.state.validity.pj, { status: 'invalid', reason: 'not-admin' });
  assert.equal(pending.state.settings.flowAccounts, undefined);
  assert.equal(pending.state.people.anna, undefined);
  // once the initialiser's stamp arrives, the earliest verified workspace_initialized wins: Anna
  const stamped = run([jonInit, fa, jonSelf]);
  assert.equal(stamped.state.admin.email, MAIL.anna);
  assert.deepEqual(stamped.state.validity.fa, { status: 'invalid', reason: 'not-admin' });
  assert.equal(stamped.state.settings.flowAccounts, undefined);
  assert.ok(stamped.state.people.anna.roles.includes('admin'));
});

test('initialiser\'s workspace_initialized unstamped + a member\'s stamped person_upsert: no admin', () => {
  const early = ev('pj', T(6), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.jon, roles: ['admin'] }, 'jon');
  const { state } = run([early, role('x', T(10), 'jon')], { unstamped: ['ws'] });
  assert.equal(state.admin.email, null);
  assert.deepEqual(state.validity.pj, { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(state.validity.x, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.people.jon, undefined);
});

test('a tampered first workspace_initialized is no candidate: re-initialisation by the admin recovers', () => {
  const ws = init(), again = init('anna', T(12)); again.id = 'ws2'; again._file = 'ws2.json';
  const { state } = run([again, role('y', T(12, 5), 'anna')], { stamps: { ws: stampOf(ws, MAIL.anna, ws.at, { versionLabel: '2.0' }) } });
  assert.equal(state.admin.email, MAIL.anna);
  assert.equal(state.admin.eventId, 'ws2');
  assert.deepEqual(state.validity.y, { status: 'valid' });
});

test('demo mode: configuration applies as before, no admin needed', () => {
  const { state } = run([role('x', T(10), 'jon')], { mode: 'demo', base: setup().filter(e => e.id !== 'ws') });
  assert.deepEqual(state.validity.x, { status: 'valid' });
  assert.ok(state.roles['r-x']);
});

test('R6a: a non-admin cannot name themselves flow account; their flow result is not counted', () => {
  const fa = ev('fa', T(10), 'settings_set', { key: 'flowAccounts', value: [MAIL.lea] }, 'lea');
  const ar = ev('ar', '2026-03-02T09:00:00.000Z', 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] }, 'lea');
  const ac = ev('ac', '2026-03-02T11:00:00.000Z', 'approval_completed', { itemKey: KEY, outcome: 'approved', responses: [{ name: 'Marc Weber', email: MAIL.marc, response: 'Approve', comments: '', at: '2026-03-02T10:59:00.000Z' }] }, 'lea');
  const { state, item } = run([fa, ar, ac]);
  assert.deepEqual(state.validity.fa, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.settings.flowAccounts, undefined);
  assert.deepEqual(state.validity.ac, { status: 'invalid', reason: 'not-flow-account' });
  assert.equal(state.counted[KEY], undefined);
  assert.equal(item.local.state, 'sent');
});

test('R6b: a non-admin moving e-mails between records is ignored; their decision does not resolve to Anna', () => {
  const mine = ev('m1', T(10), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.anna, roles: ['r-lead'] }, 'jon');
  const hers = ev('m2', T(10, 1), 'person_upsert', { id: 'anna', name: 'Anna Keller', email: MAIL.jon, roles: ['r-lead'] }, 'jon');
  const strip = person('jon', 'Jon Meier', [], T(10, 30));        // the admin takes Jon's role away
  const d = ev('d1', '2026-03-02T10:00:00.000Z', 'decision_recorded', { itemKey: KEY, decision: 'approved', comment: '', byId: 'anna' }, 'jon', 'Anna Keller');
  const { state, item } = run([mine, hers, strip, d]);
  assert.deepEqual(state.validity.m1, { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(state.validity.m2, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.people.anna.email, MAIL.anna);
  assert.equal(state.identity.d1.personId, 'jon');
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'no-role' });
  assert.equal(item.local.state, 'none');
});

test('R6c: an admin\'s configuration without a stamp is pending and not applied; applied once the stamp arrives', () => {
  const r = role('p', T(10), 'anna');
  const pending = run([r], { unstamped: ['p'] });
  assert.deepEqual(pending.state.validity.p, { status: 'pending' });
  assert.equal(pending.state.roles['r-p'], undefined);
  const stamped = run([r]);
  assert.deepEqual(stamped.state.validity.p, { status: 'valid' });
  assert.ok(stamped.state.roles['r-p']);
});

test('R6d: a pending configuration event never changes who is admin', () => {
  const grant = person('jon', 'Jon Meier', ['r-lead', 'admin'], T(10));
  const drop = person('anna', 'Anna Keller', ['r-lead'], T(10, 5));
  const { state } = run([grant, drop, role('j', T(11), 'jon')], { unstamped: [grant.id, drop.id] });
  assert.deepEqual(state.validity[grant.id], { status: 'pending' });
  assert.equal(isAdmin(state, 'jon', T(12)), false);
  assert.equal(isAdmin(state, 'anna', T(12)), true);
  assert.deepEqual(state.validity.j, { status: 'invalid', reason: 'not-admin' });
});

test('tampered or conflicting configuration is not applied', () => {
  const t = role('t', T(10), 'anna');
  const tampered = run([t], { stamps: { t: stampOf(t, MAIL.anna, t.at, { modifiedBy: MAIL.jon }) } });
  assert.deepEqual(tampered.state.validity.t, { status: 'tampered' });
  assert.equal(tampered.state.roles['r-t'], undefined);
  const copy = { ...t, _file: 'copy.json', payload: { ...t.payload, name: 'Other' } };
  const conflict = run([t, copy]);
  assert.deepEqual(conflict.state.validity.t, { status: 'invalid', reason: 'conflict' });
  assert.equal(conflict.state.roles['r-t'], undefined);
});

test('identity uses only applied people, in rule-time order, independent of arrival order', () => {
  const grant = person('jon', 'Jon Meier', ['r-lead', 'admin'], T(10));
  const mine = ev('m1', T(10, 30), 'person_upsert', { id: 'lea', name: 'Lea Brunner', email: MAIL.lea, roles: ['r-lead'] }, 'jon');
  const d = ev('d1', '2026-03-02T10:00:00.000Z', 'decision_recorded', { itemKey: KEY, decision: 'approved', comment: '', byId: 'lea' }, 'lea', 'Lea Brunner');
  const a = run([grant, mine, d]);
  assert.deepEqual(a.state.validity.m1, { status: 'valid' });
  assert.deepEqual(a.state.validity.d1, { status: 'valid' });
  const b = replay([...a.all].reverse(), bundled, a.stamps, 'stamp', IMPORTS);
  assert.deepEqual(b.validity, a.state.validity);
  assert.deepEqual(b.identity, a.state.identity);
  assert.deepEqual(b.people, a.state.people);
  assert.deepEqual(b.roles, a.state.roles);
});

test('import times are normalised before comparing with definition versions; equal import times break ties by id', () => {
  const up = ev('w1', T(9, 30), 'workflow_upsert', { ...bundled[0], name: 'v2' }, 'anna');
  // 10:00+01:00 is 09:00Z: before the 09:30Z version, so the item pins version 1
  const imports = [{ id: 'i1', sourceId: 'portal', kind: 'request', importedAt: '2026-03-01T10:00:00+01:00', records: [rec()] }];
  const { item } = run([up], { imports });
  assert.equal(item.defVersion, 1);
  const two = [{ id: 'b', sourceId: 'portal', kind: 'request', importedAt: T(9), records: [rec({ requestType: 'B' })] }, { id: 'a', sourceId: 'portal', kind: 'request', importedAt: T(9), records: [rec({ requestType: 'A' })] }];
  const x = run([], { imports: two }).item, y = run([], { imports: [...two].reverse() }).item;
  assert.equal(x.requestType, 'B');
  assert.equal(y.requestType, 'B');
});

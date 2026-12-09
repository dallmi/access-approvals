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
const person = (id, name, roles, at, signer = 'anna', extra = {}) => ev('p' + id + at.slice(11, 16).replace(':', ''), at, 'person_upsert', { id, name, email: MAIL[id], roles, ...extra }, signer);
const init = (signer = 'anna', at = T(7)) => ev('ws', at, 'workspace_initialized', {}, signer);
// Anna is listed in stamps/_bootstrap.json (run's default); workspace_initialized is only a marker in stamp mode
const setup = () => [
  init(),
  person('anna', 'Anna Keller', ['r-lead', 'importer'], T(7, 30)),   // Anna signs the imports (R14)
  ev('r1', T(8), 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }, 'anna'),
  person('marc', 'Marc Weber', ['r-lead'], T(8, 10)), person('lea', 'Lea Brunner', [], T(8, 11)),
  person('jon', 'Jon Meier', ['r-lead'], T(8, 12)), person('paul', 'Paul Huber', [], T(8, 13)),
  ev('s1', T(8, 20), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' }, 'anna')
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Paul Huber', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
const IMPORTS = [{ id: 'i1', sourceId: 'portal', kind: 'request', importedAt: T(9), records: [rec()], _file: 'i1.json' }];

// every event is stamped by its `signer` unless listed in `unstamped`; `stamps` overrides single stamps;
// `bootstrap` = the admins in the site owner's stamps/_bootstrap.json (null = no file)
function run(events, { stamps = {}, mode = 'stamp', imports = IMPORTS, unstamped = [], base = setup(), bootstrap = [MAIL.anna] } = {}) {
  const all = [...base, ...events];
  const st = bootstrap ? { _bootstrap: { admins: bootstrap } } : {};
  all.forEach(e => { if (e.signer && !unstamped.includes(e.id)) st[e.id] = stampOf(e, MAIL[e.signer] || e.signer); });
  // decisions count only against imports whose stamp verifies (Task 7b): Anna's, at importedAt
  imports.forEach(i => { if (i._file) st['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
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

test('bootstrap: the e-mails in stamps/_bootstrap.json are admin; Anna\'s own first person_upsert applies', () => {
  const { state } = run([]);
  assert.equal(state.admin.via, 'bootstrap');
  assert.deepEqual(state.admin.bootstrap, [{ email: MAIL.anna, from: null, until: null }]);
  assert.deepEqual(state.validity.panna0730, { status: 'valid' });
  assert.ok(state.people.anna);
  assert.equal(isAdmin(state, 'anna', T(12)), true);
  assert.equal(isAdmin(state, 'jon', T(12)), false);
  assert.deepEqual(state.validity.r1, { status: 'valid' });
  assert.ok(state.roles['r-lead']);
  assert.deepEqual(state.validity.ws, { status: 'valid' });   // a harmless marker
});

test('bootstrap e-mails match case-insensitively; a malformed file means no bootstrap', () => {
  assert.equal(isAdmin(run([], { bootstrap: [' Anna.Keller@example.com '] }).state, 'anna', T(12)), true);
  const bad = run([], { stamps: { _bootstrap: { admins: 'anna.keller@example.com' } } });
  assert.equal(bad.state.admin.via, 'no-bootstrap');
  assert.equal(bad.state.people.anna, undefined);
});

test('someone else cannot create the bootstrap admin\'s record', () => {
  const fake = ev('pf', T(7), 'person_upsert', { id: 'anna2', name: 'Anna Keller', email: MAIL.anna, roles: [] }, 'jon');
  const { state } = run([fake]);
  assert.deepEqual(state.validity.pf, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.people.anna2, undefined);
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

test('configuration cannot remove a bootstrap admin: invalid/bootstrap-admin', () => {
  const gone = ev('rm', T(10, 1), 'person_remove', { id: 'anna' }, 'anna');
  const moved = person('anna', 'Anna Keller', ['r-lead'], T(10, 2), 'anna', { email: 'other@example.com' });
  const { state } = run([gone, moved]);
  assert.deepEqual(state.validity.rm, { status: 'invalid', reason: 'bootstrap-admin' });
  assert.deepEqual(state.validity[moved.id], { status: 'invalid', reason: 'bootstrap-admin' });
  assert.equal(state.people.anna.email, MAIL.anna);
  // dropping the role changes nothing about her rights: the file makes her admin
  const drop = person('anna', 'Anna Keller', ['r-lead'], T(10, 3));
  const d = run([person('anna', 'Anna Keller', ['r-lead', 'admin'], T(10)), drop]);
  assert.deepEqual(d.state.validity[drop.id], { status: 'valid' });
  assert.equal(isAdmin(d.state, 'anna', T(12)), true);
});

test('last admin: bootstrap admins count; without one, removing the only admin is invalid/last-admin (author mode)', () => {
  const grant = person('marc', 'Marc Weber', ['r-lead', 'admin'], T(10));
  const strip = person('marc', 'Marc Weber', ['r-lead'], T(10, 5));
  const { state } = run([grant, strip]);
  assert.deepEqual(state.validity[strip.id], { status: 'valid' });   // Anna (bootstrap) remains
  assert.equal(isAdmin(state, 'marc', T(12)), false);
  // author mode: the first person is the only admin, and may not drop it
  const base = setup().filter(e => e.id !== 'ws').map(e => ({ ...e, account: MAIL[e.signer] }));
  const drop = { ...person('anna', 'Anna Keller', ['r-lead'], T(10)), account: MAIL.anna };
  const gone = { ...ev('rm', T(10, 1), 'person_remove', { id: 'anna' }, 'anna'), account: MAIL.anna };
  const a = run([drop, gone], { base, mode: 'author' });
  assert.deepEqual(a.state.validity[drop.id], { status: 'invalid', reason: 'last-admin' });
  assert.deepEqual(a.state.validity.rm, { status: 'invalid', reason: 'last-admin' });
  assert.ok(a.state.people.anna.roles.includes('admin'));
});

test('the admin role cannot be removed or redefined', () => {
  const { state } = run([ev('rr', T(10), 'role_remove', { id: 'admin' }, 'anna'), ev('ru', T(10, 1), 'role_upsert', { id: 'admin', name: 'Boss', requestTypes: ['*'], platforms: ['*'] }, 'anna')]);
  assert.deepEqual(state.validity.rr, { status: 'invalid', reason: 'built-in' });
  assert.deepEqual(state.validity.ru, { status: 'invalid', reason: 'built-in' });
  assert.equal(state.roles.admin.name, 'Admin');
  assert.deepEqual(state.roles.admin.grants, []);
});

test('a granted admin may step down; their later configuration no longer counts', () => {
  const grant = person('marc', 'Marc Weber', ['r-lead', 'admin'], T(10));
  const down = person('marc', 'Marc Weber', ['r-lead'], T(10, 5), 'marc');
  const { state } = run([grant, down, role('z', T(11), 'marc')]);
  assert.deepEqual(state.validity[down.id], { status: 'valid' });
  assert.equal(isAdmin(state, 'marc', T(12)), false);
  assert.deepEqual(state.validity.z, { status: 'invalid', reason: 'not-admin' });
});

test('the site owner adds Jon to the bootstrap file: Jon is admin', () => {
  const r = role('j', T(11), 'jon');
  assert.deepEqual(run([r]).state.validity.j, { status: 'invalid', reason: 'not-admin' });
  const { state } = run([r], { bootstrap: [MAIL.anna, MAIL.jon] });
  assert.deepEqual(state.validity.j, { status: 'valid' });
  assert.equal(isAdmin(state, 'jon', T(12)), true);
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
  assert.deepEqual(state.validity.r1, { status: 'valid' });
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

test('stamp mode without the bootstrap file: no admin, every configuration invalid/no-bootstrap', () => {
  const { state } = run([], { bootstrap: null });
  assert.equal(state.admin.via, 'no-bootstrap');
  assert.equal(state.people.anna, undefined);
  assert.deepEqual(state.validity.r1, { status: 'invalid', reason: 'no-bootstrap' });
  assert.deepEqual(state.validity.ws, { status: 'invalid', reason: 'no-bootstrap' });
});

test('Anna is admin regardless of any workspace_initialized: a member\'s earlier stamped one grants nothing', () => {
  const jonInit = init('jon', T(6)); jonInit.id = 'wsj'; jonInit._file = 'wsj.json';
  const fa = ev('fa', T(10), 'settings_set', { key: 'flowAccounts', value: [MAIL.jon] }, 'jon');
  const { state } = run([jonInit, fa], { unstamped: ['ws'] });
  assert.deepEqual(state.validity['wsj'], { status: 'invalid', reason: 'not-admin' });
  assert.deepEqual(state.validity.fa, { status: 'invalid', reason: 'not-admin' });
  assert.equal(state.settings.flowAccounts, undefined);
  assert.equal(isAdmin(state, 'anna', T(12)), true);
  assert.equal(isAdmin(state, 'jon', T(12)), false);
});

test('R8: tamper, conflict and delete takeovers of workspace_initialized leave Jon without admin', () => {
  const jonInit = init('jon', T(11)); jonInit.id = 'wsj'; jonInit._file = 'wsj.json';
  const fa = ev('fa', T(11, 5), 'settings_set', { key: 'flowAccounts', value: [MAIL.jon] }, 'jon');
  const check = (state, what) => {
    assert.equal(isAdmin(state, 'jon', T(12)), false, what);
    assert.deepEqual(state.validity.fa, { status: 'invalid', reason: 'not-admin' }, what);
    assert.equal(state.settings.flowAccounts, undefined, what);
    assert.equal(isAdmin(state, 'anna', T(12)), true, what);
  };
  const ws = init();
  // tamper: Jon edits Anna's file, then saves his own
  check(run([jonInit, fa], { stamps: { ws: stampOf(ws, MAIL.anna, ws.at, { modifiedBy: MAIL.jon, versionLabel: '2.0' }) } }).state, 'tamper');
  // conflict: a copy of Anna's event id under another file name
  check(run([{ ...ws, _file: 'copy.json', signer: 'jon' }, jonInit, fa]).state, 'conflict');
  // delete: Anna's file is gone
  check(run([jonInit, fa], { base: setup().filter(e => e.id !== 'ws') }).state, 'delete');
});

test('R10: dated bootstrap: Anna until T, Jon from T keeps Anna\'s earlier configuration and Jon\'s grant', () => {
  const grant = person('marc', 'Marc Weber', ['r-lead', 'admin'], T(10));            // Anna grants Marc admin
  const jonSelf = ev('pj', T(11, 30), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.jon, roles: ['r-lead', 'admin'] }, 'jon');
  const late = role('late', T(12), 'anna');                                          // Anna after her `until`
  const boot = [{ email: MAIL.anna, until: T(11) }, { email: MAIL.jon, from: T(11) }];
  const { state } = run([grant, jonSelf, late], { bootstrap: boot });
  assert.deepEqual(state.validity.panna0730, { status: 'valid' });
  assert.deepEqual(state.validity.r1, { status: 'valid' });
  assert.deepEqual(state.validity[grant.id], { status: 'valid' });
  assert.ok(state.people.anna && state.people.marc && state.roles['r-lead']);
  assert.deepEqual(state.validity.pj, { status: 'valid' });
  assert.equal(isAdmin(state, 'marc', T(13)), true);
  assert.equal(isAdmin(state, 'jon', T(13)), true);
  assert.equal(isAdmin(state, 'anna', T(13)), false);
  assert.equal(isAdmin(state, 'anna', T(10)), true);
  assert.deepEqual(state.validity.late, { status: 'invalid', reason: 'not-admin' });
});

test('R10: a bootstrap entry protects its record only while it is valid', () => {
  const gone = ev('rm', T(12), 'person_remove', { id: 'anna' }, 'jon');
  const boot = [{ email: MAIL.anna, until: T(11) }, { email: MAIL.jon, from: T(11) }];
  const { state } = run([ev('pj', T(11, 30), 'person_upsert', { id: 'jon', name: 'Jon Meier', email: MAIL.jon, roles: [] }, 'jon'), gone], { bootstrap: boot });
  assert.deepEqual(state.validity.rm, { status: 'valid' });
  assert.equal(state.people.anna, undefined);
  const early = run([ev('rm', T(10), 'person_remove', { id: 'anna' }, 'anna')], { bootstrap: boot });
  assert.deepEqual(early.state.validity.rm, { status: 'invalid', reason: 'bootstrap-admin' });
});

test('R10: plain strings still work; invalid entries are ignored; no valid entry = no-bootstrap', () => {
  const mixed = run([], { bootstrap: [MAIL.anna, { from: T(1) }, { email: MAIL.jon, from: 'not a date' }, 42] });
  assert.equal(mixed.state.admin.via, 'bootstrap');
  assert.deepEqual(mixed.state.admin.bootstrap.map(x => x.email), [MAIL.anna]);
  assert.equal(isAdmin(mixed.state, 'anna', T(12)), true);
  const none = run([], { bootstrap: [{ email: MAIL.anna, until: 'soon' }, { from: T(1) }] });
  assert.equal(none.state.admin.via, 'no-bootstrap');
  assert.deepEqual(none.state.validity.r1, { status: 'invalid', reason: 'no-bootstrap' });
});

test('R10: an event with id "_bootstrap" never uses the bootstrap file as its stamp (I2: it is invalid/bad-id)', () => {
  const e = ev('_bootstrap', T(10), 'role_upsert', { id: 'r-u', name: 'U', requestTypes: ['*'], platforms: ['*'] }, null);
  const { state } = run([e]);
  assert.equal(state.identity._bootstrap.status, 'bad-id');
  assert.deepEqual(state.validity._bootstrap, { status: 'invalid', reason: 'bad-id' });
  assert.equal(state.roles['r-u'], undefined);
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

test('tampered configuration is not applied (stamp without body); a copy under another file name has no effect (R13)', () => {
  const t = role('t', T(10), 'anna');
  const tampered = run([t], { stamps: { t: stampOf(t, MAIL.anna, t.at, { modifiedBy: MAIL.jon }) } });
  assert.deepEqual(tampered.state.validity.t, { status: 'tampered' });
  assert.equal(tampered.state.roles['r-t'], undefined);
  const copy = { ...t, _file: 'copy.json', payload: { ...t.payload, name: 'Other' } };
  // the stamp names t.json: that file resolves normally, the copy is conflict and changes nothing
  const conflict = run([t, copy], { stamps: { t: stampOf(t, MAIL.anna) } });
  assert.deepEqual(conflict.state.validity.t, { status: 'valid' });
  assert.equal(conflict.state.roles['r-t'].name, t.payload.name);
  assert.deepEqual(conflict.state.copies, [{ kind: 'event', id: 't', file: 'copy.json' }]);
  // no stamp names either file: the id is conflict as a whole, nothing applied
  const unstamped = run([t, copy], { unstamped: ['t'] });
  assert.deepEqual(unstamped.state.validity.t, { status: 'invalid', reason: 'conflict' });
  assert.equal(unstamped.state.roles['r-t'], undefined);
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

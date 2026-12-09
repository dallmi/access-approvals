// Trusted imports and visible deletions (Task 7b, rulings R7 and R9). TZ=UTC comes from the npm script "test:core".
// Any member can write files into imports/. In stamp mode a decision is judged only against imports whose stamp
// (stamps/import-<importId>.json, written by the identity stamp flow) is verified; the display still uses all imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-10T12:00:00Z');
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', jon: 'jon.meier@example.com', paul: 'paul.huber@example.com', admin: 'admin@example.com' };

const ev = (id, at, type, payload, by = 'Admin') => ({ id, at, type, by, payload, _file: id + '.json' });
const stampOf = (x, email, created, o = {}) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, ...o });
const person = (id, name, roles) => ev('p' + id, '2026-03-01T08:10:00.000Z', 'person_upsert', { id, name, email: MAIL[id], roles });
const setup = () => [
  ev('r1', '2026-03-01T08:00:00.000Z', 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  ev('r2', '2026-03-01T08:00:01.000Z', 'role_upsert', { id: 'r-comms', name: 'Comms', requestTypes: ['New access'], platforms: ['*'] }),
  // everyone who signs an import holds `importer` (R14); the admin signs most of them
  person('anna', 'Anna Keller', ['r-lead', 'importer']), person('lea', 'Lea Brunner', ['r-comms', 'importer']), person('paul', 'Paul Huber', ['r-lead']),
  ev('pimp', '2026-03-01T08:10:00.000Z', 'person_upsert', { id: 'adm', name: 'Ada Admin', email: MAIL.admin, roles: ['importer'] }),
  ev('s1', '2026-03-01T08:20:00.000Z', 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Paul Huber', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
// an import as FolderStore reads it: `_file` = the real file name (never persisted)
const imp = (id, importedAt, records, file = id + '.json') => ({ id, sourceId: 'portal', kind: 'request', importedAt, records, _file: file });
const decide = (id, at, who) => ev(id, at, 'decision_recorded', { itemKey: KEY, decision: 'approved', comment: '', byId: who }, who);
const D_AT = '2026-03-02T10:00:00.000Z';

// events: setup stamped by the admin, decisions by the person they name. imports: stamped by the admin
// (created = importedAt) unless listed in `unstampedImports`; `stamps` overrides or adds single stamps.
function run(events, { imports = [imp('i1', '2026-03-01T09:00:00.000Z', [rec()])], stamps = {}, unstampedImports = [], mode = 'stamp' } = {}) {
  const all = [...setup(), ...events];
  const st = { _bootstrap: { admins: [MAIL.admin] } };
  all.forEach(e => { st[e.id] = stampOf(e, e.type === 'decision_recorded' ? MAIL[e.payload.byId] : MAIL.admin, e.at); });
  imports.forEach(i => { if (!unstampedImports.includes(i.id)) st['import-' + i.id] = stampOf(i, MAIL.admin, i.importedAt); });
  Object.assign(st, stamps);
  const state = replay(all, bundled, st, mode, imports);
  return { state, item: deriveAccess(state, imports, NOW).byKey.get(KEY) };
}

test('(a) a forged later import that drops the self relation cannot make a self-decision valid (union)', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const forged = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestedFor: 'Nina Graf' })]);
  // stamped by a colleague (Lea): Paul's own import would already be invalid/own-import (R12)
  const { state, item } = run([decide('d1', D_AT, 'paul')], { imports: [i1, forged], stamps: { 'import-i2': stampOf(forged, MAIL.lea, forged.importedAt) } });
  assert.equal(state.importTrust.i2.status, 'verified');
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'self' });
  assert.equal(item.local.state, 'none');
  assert.equal(item.requestedFor, 'Nina Graf');   // the display still uses the latest import
});

test('(a) requestedBy counts for the union too', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ requestedBy: 'Paul Huber', requestedFor: 'Nina Graf' })]);
  const later = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestedBy: 'Nina Graf', requestedFor: 'Nina Graf' })]);
  const { state } = run([decide('d1', D_AT, 'paul')], { imports: [i1, later] });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'self' });
});

test('(b) an unstamped import that routes the request to the member\'s role: pending; valid once its stamp verifies', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ requestType: 'Rotation' })]);
  const i2 = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestType: 'New access' })]);
  const before = run([decide('d1', D_AT, 'lea')], { imports: [i1, i2], unstampedImports: ['i2'] });
  assert.equal(before.state.importTrust.i2.status, 'pending');
  assert.deepEqual(before.state.validity.d1, { status: 'pending' });
  assert.equal(before.item.local.state, 'none');
  assert.equal(before.item.requestType, 'New access');   // shown from the latest import, not counted
  const after = run([decide('d1', D_AT, 'lea')], { imports: [i1, i2] });
  assert.deepEqual(after.state.validity.d1, { status: 'valid' });
  assert.equal(after.item.local.state, 'approved');
  // stamped, but created on the server after the decision: judged against i1 -> no-role
  const late = run([decide('d1', D_AT, 'lea')], { imports: [i1, i2], stamps: { 'import-i2': stampOf(i2, MAIL.admin, '2026-03-02T11:00:00Z') } });
  assert.deepEqual(late.state.validity.d1, { status: 'invalid', reason: 'no-role' });
});

test('(c) an import stamp made for another file name: the import is not trusted', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const { state, item } = run([decide('d1', D_AT, 'anna')], { imports: [i1], stamps: { 'import-i1': { ...stampOf(i1, MAIL.admin, i1.importedAt), fileName: 'other.json' } } });
  assert.equal(state.importTrust.i1.status, 'conflict');
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
  assert.equal(item.local.state, 'none');
});

test('(d) a duplicate import id: the file the stamp names is trusted, the copy is conflict (R13); no matching file: untrusted', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const copy = imp('i1', '2026-03-01T09:30:00.000Z', [rec({ requestType: 'Rotation' })], 'copy.json');
  for (const imports of [[i1, copy], [copy, i1]]) {
    const { state } = run([decide('d1', D_AT, 'anna')], { imports, stamps: { 'import-i1': stampOf(i1, MAIL.admin, i1.importedAt) } });
    assert.equal(state.importTrust.i1.status, 'verified');
    assert.deepEqual(state.copies, [{ kind: 'import', id: 'i1', file: 'copy.json' }]);
    assert.deepEqual(state.validity.d1, { status: 'valid' });
  }
  // two files under the same name (two source folders) and a stamp without body: neither can be told apart
  const twin = { ...i1, sourceId: 'other' };
  const { state } = run([decide('d1', D_AT, 'anna')], { imports: [i1, twin], stamps: { 'import-i1': stampOf(i1, MAIL.admin, i1.importedAt) } });
  assert.equal(state.importTrust.i1.status, 'conflict');
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
});

test('(e) no trusted import at or before the decision\'s rule time: invalid/untrusted-item; pending while an import is unstamped', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const late = run([decide('d1', D_AT, 'anna')], { imports: [i1], stamps: { 'import-i1': stampOf(i1, MAIL.admin, '2026-03-03T00:00:00Z') } });
  assert.deepEqual(late.state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
  const unstamped = run([decide('d1', D_AT, 'anna')], { imports: [i1], unstampedImports: ['i1'] });
  assert.deepEqual(unstamped.state.validity.d1, { status: 'pending' });
  const none = run([decide('d1', D_AT, 'anna')], { imports: [] });
  assert.deepEqual(none.state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
});

test('a trusted import without the item: still invalid/unknown-item', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ requestId: 'REQ-9' })]);
  const { state } = run([decide('d1', D_AT, 'anna')], { imports: [i1] });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'unknown-item' });
});

test('flow responses are judged against trusted imports too', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const fa = ev('fa', '2026-03-01T08:50:00.000Z', 'settings_set', { key: 'flowAccounts', value: ['flow@example.com'] });
  const ac = ev('ac', '2026-03-02T11:00:00.000Z', 'approval_completed', { itemKey: KEY, outcome: 'approved', responses: [{ email: MAIL.anna, response: 'Approve' }] }, 'Power Automate');
  const flowStamp = { ac: stampOf(ac, 'flow@example.com', ac.at) };
  const untrusted = run([fa, ac], { imports: [i1], stamps: { ...flowStamp, 'import-i1': { ...stampOf(i1, MAIL.admin, i1.importedAt), modifiedBy: MAIL.paul } } });
  assert.equal(untrusted.state.importTrust.i1.status, 'tampered');
  assert.deepEqual(untrusted.state.flow[KEY].completed.checked.map(r => [r.status, r.reason]), [['invalid', 'untrusted-item']]);
  assert.notEqual(untrusted.item.local.state, 'approved');
  const trusted = run([fa, ac], { imports: [i1], stamps: flowStamp });
  assert.equal(trusted.item.local.state, 'approved');
});

test('(f) a stamp without its event file is listed as a deleted event; an import stamp without its import as deleted-import', () => {
  const gone = ev('zz9', '2026-03-02T09:00:00.000Z', 'decision_recorded', { itemKey: KEY, decision: 'rejected', byId: 'anna' });
  const goneImp = imp('i9', '2026-03-01T09:30:00.000Z', [rec()]);
  const { state } = run([decide('d1', D_AT, 'anna')], { stamps: { zz9: stampOf(gone, MAIL.anna, gone.at), 'import-i9': stampOf(goneImp, MAIL.admin, goneImp.importedAt) } });
  const deleted = state.invalid.filter(x => x.type === 'deleted' || x.type === 'deleted-import');
  assert.deepEqual(deleted.slice().sort((a, b) => a.eventId.localeCompare(b.eventId)), [
    { eventId: 'i9', type: 'deleted-import', errors: ['import file missing'] },
    { eventId: 'zz9', type: 'deleted', errors: ['event file missing'] }
  ]);
  assert.ok(!state.invalid.some(x => x.eventId === '_bootstrap'));
  // R13: the deleted import (its stamp has no body, so its source is unknown) is newer than the trusted i1 and
  // before the decision: no fall back to i1, every source fails closed
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
  // demo mode has no stamps to compare with
  assert.ok(!run([], { mode: 'demo', stamps: { zz9: stampOf(gone, MAIL.anna, gone.at) } }).state.invalid.some(x => x.type === 'deleted'));
});

test('an event cannot borrow an import stamp', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const d = { ...decide('import-i1', D_AT, 'anna'), _file: 'i1.json' };
  const st = run([d], { imports: [i1], stamps: { 'import-i1': stampOf(i1, MAIL.anna, D_AT) } });
  assert.equal(st.state.identity['import-i1'].status, 'bad-id');
  assert.deepEqual(st.state.validity['import-i1'], { status: 'invalid', reason: 'bad-id' });
});

test('(g) a verified stamp whose `created` cannot be parsed is tampered, for events and imports', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const d = decide('d1', D_AT, 'anna');
  const ev1 = run([d], { stamps: { d1: stampOf(d, MAIL.anna, 'not-a-date') } });
  assert.equal(ev1.state.identity.d1.status, 'tampered');
  assert.deepEqual(ev1.state.validity.d1, { status: 'tampered' });
  const im = run([decide('d1', D_AT, 'anna')], { imports: [i1], stamps: { 'import-i1': stampOf(i1, MAIL.admin, 'not-a-date') } });
  assert.equal(im.state.importTrust.i1.status, 'tampered');
  assert.deepEqual(im.state.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
});

test('(h) demo mode: imports need no stamps; the self check keeps using the latest import (golden parity)', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const { state, item } = run([decide('d1', D_AT, 'anna')], { mode: 'demo', imports: [i1], unstampedImports: ['i1'] });
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
  assert.deepEqual(state.importTrust.i1, { status: 'demo', email: null, time: i1.importedAt });
  // the golden demo data changes requestedBy between imports, so demo does not take the union
  const later = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestedFor: 'Nina Graf' })]);
  const notSelf = run([decide('d1', D_AT, 'paul')], { mode: 'demo', imports: [i1, later], unstampedImports: ['i1', 'i2'] });
  assert.deepEqual(notSelf.state.validity.d1, { status: 'valid' });
});

test('author mode: imports are trusted by their list author (no import stamps)', () => {
  const all = [...setup(), decide('d1', D_AT, 'anna')].map(e => ({ ...e, account: e.type === 'decision_recorded' ? MAIL[e.payload.byId] : MAIL.admin }));
  const imports = [{ ...imp('i1', '2026-03-01T09:00:00.000Z', [rec()]), account: MAIL.admin }];
  const state = replay(all, bundled, {}, 'author', imports);
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  // the union applies in author mode: a later import cannot erase Paul's self relation
  const paul = all.map(e => (e.id === 'd1' ? { ...e, payload: { ...e.payload, byId: 'paul' }, account: MAIL.paul } : e));
  const two = [...imports, { ...imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestedFor: 'Nina Graf' })]), account: MAIL.admin }];
  assert.deepEqual(replay(paul, bundled, {}, 'author', two).validity.d1, { status: 'invalid', reason: 'self' });
});

// Ruling R12: a decision judged against an import the decider stamped themselves is invalid/own-import, unless the
// decider is admin at the decision's rule time. Otherwise a member could route or reopen an item and then decide it.
test('R12: a member routes the request to their role with their own import, then decides: invalid/own-import', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ requestType: 'Rotation' })]);
  const own = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ requestType: 'New access' })]);
  const { state, item } = run([decide('d1', D_AT, 'lea')], { imports: [i1, own], stamps: { 'import-i2': stampOf(own, MAIL.lea, own.importedAt) } });
  assert.deepEqual(state.importTrust.i2, { status: 'verified', email: MAIL.lea, time: own.importedAt });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'own-import' });
  assert.equal(item.local.state, 'none');
});

test('R12: a member reopens a rejected request with their own import, then approves: invalid/own-import', () => {
  const closed = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ status: 'rejected' })]);
  const reopen = imp('i2', '2026-03-02T09:00:00.000Z', [rec({ status: 'pending' })]);
  const { state } = run([decide('d1', D_AT, 'anna')], { imports: [closed, reopen], stamps: { 'import-i2': stampOf(reopen, MAIL.anna, reopen.importedAt) } });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'own-import' });
});

test('R12: an admin may decide on their own import', () => {
  const adminP = ev('padm', '2026-03-01T08:15:00.000Z', 'person_upsert', { id: 'adm', name: 'Ada Admin', email: MAIL.admin, roles: ['r-lead', 'importer'] });
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const d = decide('d1', D_AT, 'adm');
  const { state, item } = run([adminP, d], { imports: [i1], stamps: { d1: stampOf(d, MAIL.admin, D_AT) } });
  assert.equal(state.importTrust.i1.email, MAIL.admin);
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
});

test('R12: a later import by someone else supersedes the member\'s own import', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec({ requestType: 'Rotation' })]);
  const own = imp('i2', '2026-03-02T08:00:00.000Z', [rec({ requestType: 'New access' })]);
  const byAdmin = imp('i3', '2026-03-02T09:00:00.000Z', [rec({ requestType: 'New access' })]);
  const ok = run([decide('d1', D_AT, 'lea')], { imports: [i1, own, byAdmin], stamps: { 'import-i2': stampOf(own, MAIL.lea, own.importedAt) } });
  assert.deepEqual(ok.state.validity.d1, { status: 'valid' });
  // the admin's later import routes it away again: judged against that one -> no-role, not own-import
  const away = imp('i3', '2026-03-02T09:00:00.000Z', [rec({ requestType: 'Rotation' })]);
  const no = run([decide('d1', D_AT, 'lea')], { imports: [i1, own, away], stamps: { 'import-i2': stampOf(own, MAIL.lea, own.importedAt) } });
  assert.deepEqual(no.state.validity.d1, { status: 'invalid', reason: 'no-role' });
});

test('R12: a flow response by the importer: own-import', () => {
  const i1 = imp('i1', '2026-03-01T09:00:00.000Z', [rec()]);
  const fa = ev('fa', '2026-03-01T08:50:00.000Z', 'settings_set', { key: 'flowAccounts', value: ['flow@example.com'] });
  const ac = ev('ac', '2026-03-02T11:00:00.000Z', 'approval_completed', { itemKey: KEY, outcome: 'approved', responses: [{ email: MAIL.anna, response: 'Approve' }] }, 'Power Automate');
  const { state, item } = run([fa, ac], { imports: [i1], stamps: { ac: stampOf(ac, 'flow@example.com', ac.at), 'import-i1': stampOf(i1, MAIL.anna, i1.importedAt) } });
  assert.deepEqual(state.flow[KEY].completed.checked.map(r => [r.status, r.reason]), [['invalid', 'own-import']]);
  assert.notEqual(item.local.state, 'approved');
});

test('R12 author mode: the import author is the importer; an import without author is not trusted', () => {
  const all = [...setup(), decide('d1', D_AT, 'anna')].map(e => ({ ...e, account: e.type === 'decision_recorded' ? MAIL[e.payload.byId] : MAIL.admin }));
  const own = [{ ...imp('i1', '2026-03-01T09:00:00.000Z', [rec()]), account: MAIL.anna }];
  assert.deepEqual(replay(all, bundled, {}, 'author', own).validity.d1, { status: 'invalid', reason: 'own-import' });
  const anon = [imp('i1', '2026-03-01T09:00:00.000Z', [rec()])];
  const s = replay(all, bundled, {}, 'author', anon);
  assert.equal(s.importTrust.i1.status, 'pending');
  assert.deepEqual(s.validity.d1, { status: 'pending' });
});

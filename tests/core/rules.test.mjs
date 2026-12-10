// Decision rules on replay (Task 6). TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { canDecide } from '../../core/rules.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-10T12:00:00Z');
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', jon: 'jon.meier@example.com', paul: 'paul.huber@example.com', admin: 'admin@example.com', flow: 'flow@example.com' };

// every event carries the file name it was read from; `signin` = who the stamp says created the file
const ev = (id, at, type, payload, by = 'Admin') => ({ id, at, type, by, payload, _file: id + '.json' });
const stampOf = (e, email, created = e.at, o = {}) => ({ eventId: e.id, fileName: e._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, ...o });
const person = (id, name, roles, at = '2026-03-01T08:10:00.000Z', extra = {}) => ev('p' + id, at, 'person_upsert', { id, name, email: MAIL[id], roles, ...extra });
// the admin is listed in the site owner's stamps/_bootstrap.json (BOOT), so the admin's configuration counts
const BOOT = { _bootstrap: { admins: [MAIL.admin] } };
const setup = () => [
  ev('r1', '2026-03-01T08:00:00.000Z', 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  ev('r2', '2026-03-01T08:00:01.000Z', 'role_upsert', { id: 'r-comms', name: 'Comms', requestTypes: ['New access'], platforms: ['*'] }),
  person('anna', 'Anna Keller', ['r-lead']), person('marc', 'Marc Weber', ['r-lead']), person('lea', 'Lea Brunner', ['r-comms']),
  person('jon', 'Jon Meier', []), person('paul', 'Paul Huber', ['r-lead']),
  person('admin', 'Admin', ['importer']),   // the admin signs the imports: an Importer (R14)
  ev('s1', '2026-03-01T08:20:00.000Z', 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Paul Huber', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
// `_file` = the file FolderStore read it from; decisions count only against imports whose stamp verifies (Task 7b)
const imp = (id, importedAt, records) => ({ id, sourceId: 'portal', kind: 'request', importedAt, records, _file: id + '.json' });
const importStamps = imports => Object.fromEntries(imports.map(i => ['import-' + i.id, stampOf(i, MAIL.admin, i.importedAt)]));
const IMPORTS = [imp('i1', '2026-03-01T09:00:00.000Z', [rec()])];
const decide = (id, at, who, decision = 'approved', key = KEY) => ev(id, at, 'decision_recorded', { itemKey: key, decision, comment: '', byId: who }, who);

// stamps every event: setup by the admin, decisions by the person they name (unless `stamps` overrides); every
// import is stamped by the admin at its importedAt
function run(events, { stamps = {}, mode = 'stamp', imports = IMPORTS, unstamped = [] } = {}) {
  const all = [...setup(), ...events];
  const st = { ...BOOT, ...importStamps(imports) };
  all.forEach(e => { if (!unstamped.includes(e.id)) st[e.id] = stampOf(e, e.type === 'decision_recorded' ? MAIL[e.payload.byId] : MAIL.admin); });
  Object.assign(st, stamps);
  const state = replay(all, bundled, st, mode, imports);
  const view = deriveAccess(state, imports, NOW);
  return { state, view, item: view.byKey.get(KEY) };
}

test('a person without a matching role: invalid/no-role, not counted', () => {
  const { state, item } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'jon')]);
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'no-role' });
  assert.equal(item.local.state, 'none');
  assert.equal(item.local.approvals, 0);
  assert.ok(state.invalid.some(x => x.eventId === 'd1' && x.status === 'invalid' && x.reason === 'no-role'));
});

test('the requester may not decide: invalid/self', () => {
  const { state, item } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'paul')]);
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'self' });
  assert.equal(item.local.state, 'none');
});

test('a valid decision counts', () => {
  const { state, item } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna')]);
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
  assert.deepEqual(item.local.list.map(d => d.byId), ['anna']);
  assert.deepEqual(state.invalid, []);
});

test('a second decision by the same person: invalid/already-decided', () => {
  const { state } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna'), decide('d2', '2026-03-02T11:00:00.000Z', 'anna', 'rejected')]);
  assert.deepEqual(state.validity.d2, { status: 'invalid', reason: 'already-decided' });
});

test('four-eyes: two approvals by one person count once; a second person completes it', () => {
  const need2 = ev('rq', '2026-03-01T08:30:00.000Z', 'settings_set', { key: 'requiredApprovals', value: 2 });
  const one = run([need2, decide('d1', '2026-03-02T10:00:00.000Z', 'anna'), decide('d2', '2026-03-02T11:00:00.000Z', 'anna')]);
  assert.equal(one.item.local.need, 2);
  assert.equal(one.item.local.approvals, 1);
  assert.equal(one.item.local.state, 'partial');
  assert.equal(one.state.validity.d2.reason, 'already-decided');
  const two = run([need2, decide('d1', '2026-03-02T10:00:00.000Z', 'anna'), decide('d2', '2026-03-02T11:00:00.000Z', 'anna'), decide('d3', '2026-03-02T12:00:00.000Z', 'marc')]);
  assert.equal(two.item.local.approvals, 2);
  assert.equal(two.item.local.state, 'approved');
});

test('a decision after the item is decided: invalid/item-closed', () => {
  const { state } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna'), decide('d2', '2026-03-02T11:00:00.000Z', 'marc')]);
  assert.deepEqual(state.validity.d2, { status: 'invalid', reason: 'item-closed' });
});

test('backdated `at`: judged at the stamp time, after the role was removed -> invalid/no-role', () => {
  const removal = person('marc', 'Marc Weber', [], '2026-03-03T10:00:00.000Z');
  removal.id = 'pmarc2'; removal._file = 'pmarc2.json';
  const d = decide('d1', '2026-03-02T10:00:00.000Z', 'marc');   // claims to be before the removal
  const late = run([removal, d], { stamps: { d1: stampOf(d, MAIL.marc, '2026-03-04T09:00:00Z') } });
  assert.deepEqual(late.state.validity.d1, { status: 'invalid', reason: 'no-role' });
  assert.equal(late.item.local.state, 'none');
  const early = run([removal, d], { stamps: { d1: stampOf(d, MAIL.marc, '2026-03-02T10:01:00Z') } });
  assert.deepEqual(early.state.validity.d1, { status: 'valid' });
});

test('the import changes after the decision (requestedFor names the decider): the decision stays valid', () => {
  const imports = [...IMPORTS, imp('i2', '2026-03-05T09:00:00.000Z', [rec({ requestedFor: 'Anna Keller' })])];
  const { state, item } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna')], { imports });
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
});

test('a decision on an item no import contained at that time: invalid/unknown-item', () => {
  const { state } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna', 'approved', 'req:portal:REQ-9')]);
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'unknown-item' });
});

test('a decision without a stamp is pending and not counted', () => {
  const { state, item } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'anna')], { unstamped: ['d1'] });
  assert.deepEqual(state.validity.d1, { status: 'pending' });
  assert.equal(item.local.state, 'none');
  assert.equal(item.local.list.length, 0);
  assert.deepEqual(item.uncounted.map(d => [d.eventId, d.status]), [['d1', 'pending']]);
});

test('replay without a mode fails closed (stamp mode): unstamped decisions are pending', () => {
  const all = [...setup(), decide('d1', '2026-03-02T10:00:00.000Z', 'anna')];
  assert.equal(replay(all, bundled, {}, undefined, IMPORTS).validity.d1.status, 'pending');
  assert.equal(replay(all, bundled).identity.d1.status, 'pending');
});

test('a tampered stamp (no body): tampered, not counted; a copy of the id under another file name: conflict, no effect', () => {
  const d = decide('d1', '2026-03-02T10:00:00.000Z', 'anna');
  const t = run([d], { stamps: { d1: stampOf(d, MAIL.anna, d.at, { versionLabel: '2.0' }) } });
  assert.deepEqual(t.state.validity.d1, { status: 'tampered' });
  assert.equal(t.item.local.state, 'none');
  const copy = { ...d, _file: 'copy.json' };
  const c = run([d, copy], { stamps: { d1: stampOf(d, MAIL.anna) } });
  assert.deepEqual(c.state.validity.d1, { status: 'valid' });
  assert.deepEqual(c.state.copies, [{ kind: 'event', id: 'd1', file: 'copy.json' }]);
  const none = run([d, copy], { unstamped: ['d1'] });
  assert.deepEqual(none.state.validity.d1, { status: 'invalid', reason: 'conflict' });
  assert.equal(none.item.local.state, 'none');
});

test('a stamp without `created` is treated as tampered', () => {
  const d = decide('d1', '2026-03-02T10:00:00.000Z', 'anna');
  const st = stampOf(d, MAIL.anna); delete st.created;
  const { state } = run([d], { stamps: { d1: st } });
  assert.equal(state.identity.d1.status, 'tampered');
  assert.deepEqual(state.validity.d1, { status: 'tampered' });
});

test('label differs from the sign-in: counted for the signed-in person, never the label', () => {
  const d = decide('d1', '2026-03-02T10:00:00.000Z', 'lea');   // label Lea, signed in as Anna
  const { state, item } = run([d], { stamps: { d1: stampOf(d, MAIL.anna) } });
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.deepEqual(item.local.list.map(x => x.byId), ['anna']);
});

test('a sign-in that matches no person: invalid/unknown-person', () => {
  const d = decide('d1', '2026-03-02T10:00:00.000Z', 'anna');
  const { state } = run([d], { stamps: { d1: stampOf(d, 'stranger@example.com') } });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'unknown-person' });
});

test('with sod.noSelfDecision off, the requester may decide', () => {
  const def = { ...bundled[0], sod: { ...bundled[0].sod, noSelfDecision: false } };
  const up = ev('w1', '2026-03-01T08:40:00.000Z', 'workflow_upsert', def);   // before the import: the item pins this version
  const { state, item } = run([up, decide('d1', '2026-03-02T10:00:00.000Z', 'paul')]);
  assert.deepEqual(state.validity.d1, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
});

const flowSetup = () => [
  ev('fa', '2026-03-01T08:50:00.000Z', 'settings_set', { key: 'flowAccounts', value: [MAIL.flow] }),
  ev('ar', '2026-03-02T09:00:00.000Z', 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] }, 'Lea Brunner')
];
const completed = (responses) => ev('ac', '2026-03-02T11:00:00.000Z', 'approval_completed', { itemKey: KEY, outcome: 'approved', responses }, 'Power Automate');
const marcApproves = [{ name: 'Marc Weber', email: MAIL.marc, response: 'Approve', comments: '', at: '2026-03-02T10:59:00.000Z' }];

test('a flow result stamped by someone outside flowAccounts: invalid/not-flow-account', () => {
  const c = completed(marcApproves);
  const { state, item } = run([...flowSetup(), c], { stamps: { ac: stampOf(c, MAIL.lea) } });
  assert.deepEqual(state.validity.ac, { status: 'invalid', reason: 'not-flow-account' });
  assert.notEqual(item.local.state, 'approved');
  assert.equal(item.local.state, 'sent');
});

test('a flow result stamped by the flow account counts the responder\'s approval', () => {
  const c = completed(marcApproves);
  const { state, item } = run([...flowSetup(), c], { stamps: { ac: stampOf(c, MAIL.flow) } });
  assert.deepEqual(state.validity.ac, { status: 'valid' });
  assert.equal(item.local.state, 'approved');
  assert.equal(item.local.via, 'flow');
  assert.deepEqual(state.validity.ar, { status: 'valid' });
});

test('a flow response from a person without the role is not counted', () => {
  const c = completed([{ name: 'Jon Meier', email: MAIL.jon, response: 'Approve', comments: '', at: '2026-03-02T10:59:00.000Z' }]);
  const { item } = run([...flowSetup(), c], { stamps: { ac: stampOf(c, MAIL.flow) } });
  assert.notEqual(item.local.state, 'approved');
  assert.deepEqual(item.flow.completed.checked.map(r => [r.email, r.status, r.reason]), [[MAIL.jon, 'invalid', 'no-role']]);
});

test('the result is independent of arrival order', () => {
  const removal = person('marc', 'Marc Weber', [], '2026-03-03T10:00:00.000Z'); removal.id = 'pmarc2'; removal._file = 'pmarc2.json';
  const events = [...setup(), removal, decide('d1', '2026-03-02T10:00:00.000Z', 'anna'), decide('d2', '2026-03-02T11:00:00.000Z', 'anna'), decide('d3', '2026-03-02T09:00:00.000Z', 'marc'), decide('d4', '2026-03-02T12:00:00.000Z', 'jon')];
  const st = { ...BOOT, ...importStamps(IMPORTS) }; events.forEach(e => { st[e.id] = stampOf(e, e.type === 'decision_recorded' ? MAIL[e.payload.byId] : MAIL.admin); });
  st.d3 = stampOf(events.find(e => e.id === 'd3'), MAIL.marc, '2026-03-04T00:00:00Z');
  const a = replay(events, bundled, st, 'stamp', IMPORTS), b = replay([...events].reverse(), bundled, st, 'stamp', IMPORTS);
  assert.deepEqual(a.validity, b.validity);
  assert.deepEqual(a.decisions, b.decisions);
  assert.deepEqual(a.invalid, b.invalid);
});

test('an event id like "constructor" is not a duplicate', () => {
  const d = decide('constructor', '2026-03-02T10:00:00.000Z', 'anna');
  const { state } = run([d]);
  assert.equal(state.identity.constructor.status, 'verified');
  assert.deepEqual(state.validity.constructor, { status: 'valid' });
});

test('demo mode: the rules still apply, identity comes from the label', () => {
  const { state } = run([decide('d1', '2026-03-02T10:00:00.000Z', 'jon'), decide('d2', '2026-03-02T10:00:00.000Z', 'anna')], { mode: 'demo' });
  assert.deepEqual(state.validity.d1, { status: 'invalid', reason: 'no-role' });
  assert.deepEqual(state.validity.d2, { status: 'valid' });
});

test('configuration events get a validity from the sign-in', () => {
  const { state } = run([], { unstamped: ['r1'] });
  assert.deepEqual(state.validity.r1, { status: 'pending' });
  assert.deepEqual(state.validity.s1, { status: 'valid' });
});

test('canDecide directly: ok, no-email, item-closed', () => {
  const { state, item } = run([]);
  assert.deepEqual(canDecide(state, 'access-approvals', 'decide', item, 'anna', '2026-03-05T00:00:00.000Z'), { ok: true });
  assert.deepEqual(canDecide(state, 'access-approvals', 'decide', item, 'nobody', '2026-03-05T00:00:00.000Z'), { ok: false, reason: 'no-role' });
  const jonNoMail = person('jon', 'Jon Meier', ['r-lead'], '2026-03-01T08:15:00.000Z', { email: '' }); jonNoMail.id = 'pjon2'; jonNoMail._file = 'pjon2.json';
  const noMail = run([jonNoMail]);
  assert.deepEqual(canDecide(noMail.state, 'access-approvals', 'decide', noMail.item, 'jon', '2026-03-05T00:00:00.000Z'), { ok: false, reason: 'no-email' });
  assert.deepEqual(canDecide(state, 'access-approvals', 'decide', { ...item, status: 'approved' }, 'anna', '2026-03-05T00:00:00.000Z'), { ok: false, reason: 'item-closed' });
});

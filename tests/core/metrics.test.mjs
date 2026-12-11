// Metrics for Access Approvals (spec 5.11): time to decision, decided via tool/flow, open by age, people involved,
// rotations on time, per month and the manually entered baseline. TZ=UTC comes from the npm script "test:core".
// Stamp mode: Anna is the bootstrap admin, holds `importer` (R14) and signs the configuration and the imports;
// every other event is signed by the person who acted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { buildDigest } from '../../core/digest.js';
import { metrics } from '../../core/metrics.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-31T12:00:00.000Z');
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', paul: 'paul.huber@example.com', flow: 'flow@example.com' };
const NAME = { anna: 'Anna Keller', marc: 'Marc Weber', lea: 'Lea Brunner', paul: 'Paul Huber', flow: 'Approval flow' };
const T0 = '2026-01-01T07:00:00.000Z';
const at = (day, h = 10) => `${day}T${String(h).padStart(2, '0')}:00:00.000Z`;
const ev = (id, time, type, payload, who = 'anna') => ({ id, at: time, type, by: NAME[who], payload, _file: id + '.json', _who: who });
const person = (id, roles, i) => ev('pe' + id, `2026-01-01T07:3${i}:00.000Z`, 'person_upsert', { id: 'p-' + id, name: NAME[id], email: MAIL[id], roles });
const base = () => [
  ev('r1', T0, 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  person('anna', ['r-lead', 'importer'], 0), person('marc', ['r-lead'], 1), person('lea', [], 2), person('paul', ['r-lead'], 3),
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (requestId, requestedAt, o = {}) => ({ requestId, account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Nina Graf', requestedBy: 'Nina Graf', requestedAt, status: 'pending', ...o });
const imp = records => [{ id: 'i1', sourceId: 'portal', kind: 'request', importedAt: '2026-01-01T09:00:00.000Z', records, _file: 'i1.json' }];
const key = id => 'req:portal:' + id;
const decide = (id, time, reqId, who, decision = 'approved') => ev(id, time, 'decision_recorded', { itemKey: key(reqId), decision, comment: '', byId: 'p-' + who }, who);
const stampOf = (x, email, created) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created });

// `created` overrides a stamp's server time per event id (the rule time), else it equals the event's `at`
function world(events, records = [], { mode = 'stamp', created = {} } = {}) {
  const all = [...base(), ...events];
  const imports = records.length ? imp(records) : [];
  const stamps = mode === 'stamp' ? { _bootstrap: { admins: [MAIL.anna] } } : {};
  if (mode === 'stamp') {
    all.forEach(e => { stamps[e.id] = stampOf(e, MAIL[e._who], created[e.id] || e.at); });
    imports.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
  }
  const c = replay(all.map(({ _who, ...e }) => e), bundled, stamps, mode, imports);
  return { c, view: deriveAccess(c, c.imports, NOW) };
}
const hasNaN = v => (typeof v === 'number' ? Number.isNaN(v) : v && typeof v === 'object' ? Object.values(v).some(hasNaN) : false);

test('metrics: time to decision', () => {
  const { c, view } = world([
    decide('d1', at('2026-03-03'), 'REQ-1', 'marc'), decide('d2', at('2026-03-06'), 'REQ-2', 'marc'), decide('d3', at('2026-03-06', 11), 'REQ-3', 'paul')
  ], [rec('REQ-1', '2026-03-01'), rec('REQ-2', '2026-03-02'), rec('REQ-3', '2026-03-05')]);
  ['d1', 'd2', 'd3'].forEach(id => assert.equal(c.validity[id].status, 'valid', id));
  const m = metrics(c, view, NOW);
  assert.equal(m.workflow, 'access-approvals');
  assert.deepEqual(m.period, { from: '2025-12-31', to: '2026-03-31', days: 90 });
  assert.equal(m.daysToDecision.median, 2);
  assert.equal(m.daysToDecision.p90, 4);
  assert.equal(m.daysToDecision.baseline, null);
  assert.deepEqual(m.decided, { total: 3, approved: 3, rejected: 0, viaFlow: 0, viaTool: 3 });
  // every counted entry carries its rule time
  assert.equal(c.counted[key('REQ-1')][0].at, at('2026-03-03'));
});

test('metrics: flow decisions count', () => {
  // the flow's file says 03-20 (client clock), its stamp was created 03-22: the rule time closes the request
  const { c, view } = world([
    ev('st1', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'flowAccounts', value: [MAIL.flow] }),
    ev('f1', at('2026-03-20'), 'approval_completed', { itemKey: key('REQ-1'), outcome: 'Approve', responses: [{ email: MAIL.marc, response: 'Approve' }] }, 'flow')
  ], [rec('REQ-1', '2026-03-20')], { created: { f1: '2026-03-22T08:00:00.000Z' } });
  assert.equal(c.validity.f1.status, 'valid');
  assert.equal(c.counted[key('REQ-1')][0].at, '2026-03-22T08:00:00.000Z');
  const m = metrics(c, view, NOW);
  assert.deepEqual(m.decided, { total: 1, approved: 1, rejected: 0, viaFlow: 1, viaTool: 0 });
  assert.equal(m.daysToDecision.median, 2);
  // the responder took part
  assert.deepEqual(c.touch[key('REQ-1')], [{ personId: 'p-marc', at: '2026-03-22T08:00:00.000Z' }]);
});

test('metrics: rejected counts as decided', () => {
  const { view, c } = world([decide('d1', at('2026-03-10'), 'REQ-1', 'marc', 'rejected')], [rec('REQ-1', '2026-03-09')]);
  const m = metrics(c, view, NOW);
  assert.equal(m.decided.rejected, 1);
  assert.deepEqual(m.decided, { total: 1, approved: 0, rejected: 1, viaFlow: 0, viaTool: 1 });
  assert.equal(m.daysToDecision.median, 1);
});

test('metrics: empty and partial data', () => {
  const empty = world([]);
  const m = metrics(empty.c, empty.view, NOW);
  assert.equal(m.daysToDecision.median, null);
  assert.equal(m.daysToDecision.p90, null);
  assert.deepEqual(m.openByAge, { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 0 });
  assert.deepEqual(m.rotations, { total: 0, overdue: 0, onTimeShare: null });
  assert.equal(m.peopleInvolved.median, null);
  assert.deepEqual(m.decided, { total: 0, approved: 0, rejected: 0, viaFlow: 0, viaTool: 0 });
  assert.equal(m.months.length, 6);
  assert.ok(!hasNaN(m), JSON.stringify(m));
  // a pending request aged 10 days; one without requestedAt is in no age bucket (N2) and is decided without a duration
  const w = world([decide('d1', at('2026-03-30'), 'REQ-2', 'marc')], [rec('REQ-1', '2026-03-21'), rec('REQ-2', ''), rec('REQ-3', '')]);
  const p = metrics(w.c, w.view, NOW);
  assert.deepEqual(p.openByAge, { '0-2': 0, '3-7': 0, '8-14': 1, '15+': 0 });
  assert.equal(p.decided.total, 1);
  assert.equal(p.daysToDecision.median, null);
  assert.ok(!hasNaN(p), JSON.stringify(p));
});

test('metrics: people involved', () => {
  const { c, view } = world([
    ev('n1', at('2026-03-02'), 'note_added', { itemKey: key('REQ-1'), text: 'Checked' }, 'anna'),
    ev('a1', at('2026-03-02', 11), 'item_assigned', { itemKey: key('REQ-1'), personId: 'p-paul' }, 'marc'),
    decide('d1', at('2026-03-03'), 'REQ-1', 'paul')
  ], [rec('REQ-1', '2026-03-01')]);
  assert.deepEqual(c.touch[key('REQ-1')].map(x => x.personId), ['p-anna', 'p-marc', 'p-paul']);
  assert.equal(metrics(c, view, NOW).peopleInvolved.median, 3);
});

test('metrics: people involved in demo mode (the named person, else the label)', () => {
  const { c, view } = world([
    ev('n1', at('2026-03-02'), 'note_added', { itemKey: key('REQ-1'), text: 'Checked' }, 'anna'),
    { ...ev('n2', at('2026-03-02', 11), 'note_added', { itemKey: key('REQ-1'), text: 'Me too' }), by: 'Guest' },
    decide('d1', at('2026-03-03'), 'REQ-1', 'paul')
  ], [rec('REQ-1', '2026-03-01')], { mode: 'demo' });
  assert.deepEqual(c.touch[key('REQ-1')].map(x => x.personId), ['p-anna', 'Guest', 'p-paul']);
  assert.equal(metrics(c, view, NOW).peopleInvolved.median, 3);
});

test('metrics: an uncounted decision does not touch or close', () => {
  // Lea holds no role: her decision is invalid and counts for nothing
  const { c, view } = world([decide('d1', at('2026-03-03'), 'REQ-1', 'lea')], [rec('REQ-1', '2026-03-01')]);
  assert.equal(c.validity.d1.status, 'invalid');
  assert.equal(c.touch[key('REQ-1')], undefined);
  const m = metrics(c, view, NOW);
  assert.equal(m.decided.total, 0);
  assert.deepEqual(m.openByAge, { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 1 });
});

test('metrics: months', () => {
  const { c, view } = world([
    decide('d1', at('2026-01-10'), 'REQ-1', 'marc'), decide('d2', at('2026-03-03'), 'REQ-2', 'marc')
  ], [rec('REQ-1', '2026-01-05'), rec('REQ-2', '2026-03-01')]);
  assert.deepEqual(metrics(c, view, NOW, { months: 3 }).months, [
    { month: '2026-01', decided: 1, medianDaysToDecision: 5 },
    { month: '2026-02', decided: 0, medianDaysToDecision: null },
    { month: '2026-03', decided: 1, medianDaysToDecision: 2 }
  ]);
  // a shorter period leaves January out of `decided`, not out of `months`
  const m = metrics(c, view, NOW, { days: 30, months: 3 });
  assert.equal(m.decided.total, 1);
  assert.equal(m.months[0].decided, 1);
});

test('metrics: baseline', () => {
  const { c, view } = world([ev('st1', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'baselineDaysToDecision', value: 5 })]);
  assert.equal(c.validity.st1.status, 'valid');
  assert.equal(metrics(c, view, NOW).daysToDecision.baseline, 5);
  const none = world([]);
  assert.equal(none.c.settings.baselineDaysToDecision, null);
  assert.equal(metrics(none.c, none.view, NOW).daysToDecision.baseline, null);
});

test('metrics: rotations on time', () => {
  const c = { settings: {}, counted: {}, touch: {} };
  const view = { requests: [], rotations: [{ due: '2026-03-01', bucket: 'overdue' }, { due: '2026-05-01', bucket: 'ok' }, { due: '2026-04-02', bucket: 'week' }, { due: null, bucket: 'unknown' }] };
  assert.deepEqual(metrics(c, view, NOW).rotations, { total: 3, overdue: 1, onTimeShare: 1 - 1 / 3 });
});

test('digest keeps its fields', () => {
  const { c, view } = world([decide('d1', at('2026-03-03'), 'REQ-1', 'marc')], [rec('REQ-1', '2026-03-01')]);
  const d = buildDigest(c, view, NOW, 'Anna Keller');
  const before = ['generatedAt', 'generatedBy', 'settings', 'rotations', 'pendingRequests', 'expiringAccess', 'staleSources', 'teamEmails'];
  assert.deepEqual(Object.keys(d), [...before, 'metrics', 'rotationReminders', 'rotationEscalation']);
  assert.deepEqual(d.metrics, metrics(c, view, NOW));
});

test('metrics: four eyes (need 2) close at the second counted approval, with its via', () => {
  // need 2: approval A (tool), an invalid decision by Lea (no role), approval B (a flow response) closes it
  const { c, view } = world([
    ev('st1', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'requiredApprovals', value: 2 }),
    ev('st2', '2026-01-01T08:31:00.000Z', 'settings_set', { key: 'flowAccounts', value: [MAIL.flow] }),
    decide('d1', at('2026-03-03'), 'REQ-1', 'marc'),
    decide('d2', at('2026-03-04'), 'REQ-1', 'lea'),
    ev('f1', at('2026-03-05'), 'approval_completed', { itemKey: key('REQ-1'), outcome: 'Approve', responses: [{ email: MAIL.paul, response: 'Approve' }] }, 'flow')
  ], [rec('REQ-1', '2026-03-01')]);
  assert.equal(c.validity.d1.status, 'valid');
  assert.equal(c.validity.d2.status, 'invalid');
  assert.equal(view.byKey.get(key('REQ-1')).local.need, 2);
  const m = metrics(c, view, NOW);
  assert.deepEqual(m.decided, { total: 1, approved: 1, rejected: 0, viaFlow: 1, viaTool: 0 });
  assert.equal(m.daysToDecision.median, 4);   // 03-01 to B's time 03-05, not A's 03-03
  assert.deepEqual(m.openByAge, { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 0 });
  // approve then reject: closes as rejected at the rejection time
  const r = world([
    ev('st1', '2026-01-01T08:30:00.000Z', 'settings_set', { key: 'requiredApprovals', value: 2 }),
    decide('d1', at('2026-03-03'), 'REQ-1', 'marc'), decide('d2', at('2026-03-06'), 'REQ-1', 'paul', 'rejected')
  ], [rec('REQ-1', '2026-03-01')]);
  const rm = metrics(r.c, r.view, NOW);
  assert.deepEqual(rm.decided, { total: 1, approved: 0, rejected: 1, viaFlow: 0, viaTool: 1 });
  assert.equal(rm.daysToDecision.median, 5);
});

test('metrics: only items of access-approvals count (a copy of the workflow has its own)', () => {
  // the copy needs 2; one counted approval leaves its item open there, and it is not an access-approvals item at all
  const aa = bundled[0];
  const copy = { ...JSON.parse(JSON.stringify(aa)), id: 'aa-copy', name: 'Access Approvals (copy)' };
  copy.stages.find(s => s.id === 'decide').required = 2;
  const events = [...base(),
    ev('r2', '2026-01-01T07:01:00.000Z', 'role_upsert', { id: 'r-copy', name: 'Copy lead', grants: [{ workflow: 'aa-copy', stage: 'decide', match: { requestType: '*', platform: '*' } }] }),
    ev('pemarc2', '2026-01-01T07:40:00.000Z', 'person_upsert', { id: 'p-marc', name: NAME.marc, email: MAIL.marc, roles: ['r-lead', 'r-copy'] }),
    ev('s2', '2026-01-01T08:01:00.000Z', 'source_upsert', { id: 'copysrc', name: 'Copy portal', kind: 'request', workflow: 'aa-copy' }),
    ev('d1', at('2026-03-03'), 'decision_recorded', { itemKey: 'req:copysrc:REQ-9', decision: 'approved', comment: '', byId: 'p-marc' }, 'marc')];
  const imports = [{ id: 'i2', sourceId: 'copysrc', kind: 'request', importedAt: '2026-01-01T09:00:00.000Z', records: [rec('REQ-9', '2026-03-01')], _file: 'i2.json' }];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  events.forEach(e => { stamps[e.id] = stampOf(e, MAIL[e._who], e.at); });
  imports.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
  const c = replay(events.map(({ _who, ...e }) => e), [aa, copy], stamps, 'stamp', imports);
  const view = deriveAccess(c, c.imports, NOW);
  assert.equal(c.validity.d1.status, 'valid');
  assert.equal(view.byKey.get('req:copysrc:REQ-9').workflowId, 'aa-copy');
  assert.equal(view.byKey.get('req:copysrc:REQ-9').local.state, 'partial');
  const m = metrics(c, view, NOW);
  assert.equal(m.workflow, 'access-approvals');
  assert.deepEqual(m.decided, { total: 0, approved: 0, rejected: 0, viaFlow: 0, viaTool: 0 });
  assert.deepEqual(m.openByAge, { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 0 });
});

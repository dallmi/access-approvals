// Command layer (Task 8): execute() is pure, returns { events } | { error }; replay stays the authority.
// TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { execute } from '../../core/execute.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = '2026-03-10T12:00:00.000Z';
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', paul: 'paul.huber@example.com' };
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const ev = (id, at, type, payload, by = 'Someone') => ({ id, at, type, by, payload });
const person = (id, name, roles, at) => ev('pe' + id, at, 'person_upsert', { id: 'p-' + id, name, email: MAIL[id], roles });
// Anna signs the imports in the stamp-mode cases, so she holds `importer` (R14)
const base = () => [
  ev('r1', T(7), 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  person('anna', 'Anna Keller', ['r-lead', 'importer'], T(7, 30)), person('marc', 'Marc Weber', ['r-lead'], T(7, 31)),
  person('lea', 'Lea Brunner', [], T(7, 32)), person('paul', 'Paul Huber', ['r-lead'], T(7, 33)),
  ev('s1', T(8), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Paul Huber', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
const imp = (at = T(9)) => [{ id: 'i1', sourceId: 'portal', kind: 'request', importedAt: at, records: [rec()] }];
const actorOf = (id, extra = {}) => ({ id: 'p-' + id, name: { anna: 'Anna Keller', marc: 'Marc Weber', lea: 'Lea Brunner', paul: 'Paul Huber' }[id], email: MAIL[id], kind: 'person', ...extra });
// demo mode by default (admin checks pass as in replay); mode 'stamp' with Anna as bootstrap admin
function world(events = [], { mode = 'demo', imports = imp() } = {}) {
  const all = [...base(), ...events];
  const stamps = mode === 'stamp' ? { _bootstrap: { admins: [MAIL.anna] } } : {};
  const cfg = replay(all, bundled, stamps, mode, imports);
  return { cfg, view: deriveAccess(cfg, imports, new Date(NOW)) };
}
let n = 0;
const opts = { now: NOW, newId: () => 'new' + ++n };
const run = (state, actor, command) => execute(state, actor, command, opts);

test('decide by an allowed person returns one decision_recorded event', () => {
  const r = run(world(), actorOf('marc'), { type: 'decide', itemKey: KEY, workflow: 'access-approvals', stage: 'decide', decision: 'approved', comment: 'ok' });
  assert.equal(r.error, undefined);
  assert.equal(r.events.length, 1);
  const e = r.events[0];
  assert.equal(e.type, 'decision_recorded');
  assert.equal(e.at, NOW); assert.equal(e.by, 'Marc Weber'); assert.match(e.id, /^new\d+$/);
  assert.deepEqual(e.payload, { itemKey: KEY, workflow: 'access-approvals', stage: 'decide', decision: 'approved', comment: 'ok', byId: 'p-marc' });
});
test('a decide event returned by execute replays as valid', () => {
  const r = run(world(), actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' });
  const cfg = replay([...base(), r.events[0]], bundled, {}, 'demo', imp());
  assert.equal(cfg.validity[r.events[0].id].status, 'valid');
});
test('agents may not decide or configure', () => {
  const w = world();
  const agent = { id: 'p-marc', name: 'Bot', email: MAIL.marc, kind: 'agent' };
  assert.deepEqual(run(w, agent, { type: 'decide', itemKey: KEY, decision: 'approved' }), { error: 'agents may not decide or configure' });
  for (const c of [{ type: 'person_upsert', id: 'p-x', name: 'X' }, { type: 'settings_set', key: 'warnDays', value: 3 }, { type: 'role_remove', id: 'r-lead' }, { type: 'alias_set', alias: 'a', canonical: 'b' }, { type: 'workspace_initialized' }])
    assert.deepEqual(run(w, agent, c), { error: 'agents may not decide or configure' }, c.type);
  assert.deepEqual(run(w, { ...agent, kind: 'flow' }, { type: 'decide', itemKey: KEY, decision: 'approved' }), { error: 'flows may not decide or configure' });
});
test('agents may comment; assign, send_to_flow and import are for people only', () => {
  const agent = { id: null, name: 'Bot', email: null, kind: 'agent' };
  assert.equal(run(world(), agent, { type: 'comment', itemKey: KEY, text: 'hello' }).events[0].type, 'note_added');
  const snap = { sourceId: 'portal', sourceName: 'Portal', kind: 'request', fileName: 'r.csv', rowCount: 1, records: [rec()] };
  for (const kind of ['agent', 'flow'])
    for (const c of [{ type: 'assign', itemKey: KEY, personId: 'p-lea' }, { type: 'send_to_flow', itemKey: KEY }, { type: 'import', snapshot: snap }, { type: 'import', snapshot: snap, source: { id: 'portal', name: 'P', kind: 'request' } }])
      assert.deepEqual(run(world(), { ...agent, kind }, c), { error: 'only people may do this' }, kind + ' ' + c.type);
});
test('decide refuses without role, unknown decision, unknown item, unknown person', () => {
  const w = world();
  assert.match(run(w, actorOf('lea'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, /role/);
  assert.match(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'maybe' }).error, /decision/);
  assert.equal(run(w, actorOf('marc'), { type: 'decide', itemKey: 'req:portal:NOPE', decision: 'approved' }).error, 'unknown item');
  assert.equal(run(w, { id: 'p-ghost', name: 'G', email: null, kind: 'person' }, { type: 'decide', itemKey: KEY, decision: 'approved' }).error, 'unknown person');
});
test('decide refuses the requester (self) and a second decision', () => {
  assert.match(run(world(), actorOf('paul'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, /own request/);
  const w = world([ev('d1', T(10), 'decision_recorded', { itemKey: KEY, decision: 'approved', byId: 'p-marc' })]);
  // the item is approved now: closed
  assert.match(run(w, actorOf('anna'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, /closed/);
});
test('a decision of the same person still awaiting its check blocks a second one (stamp mode)', () => {
  const st = (e, email) => ({ eventId: e.id, fileName: e.id + '.json', createdBy: email, modifiedBy: email, created: e.at, modified: e.at, versionLabel: '1.0', stampedAt: e.at });
  const events = [...base(), ev('d1', T(10), 'decision_recorded', { itemKey: KEY, decision: 'approved', byId: 'p-marc' })];
  const stamps = { _bootstrap: { admins: [MAIL.anna] }, 'import-i1': st({ id: 'i1', at: T(9) }, MAIL.anna) };
  const imports = [{ ...imp()[0], _file: 'i1.json' }];
  events.filter(e => e.id !== 'd1').forEach(e => { e._file = e.id + '.json'; stamps[e.id] = st(e, MAIL.anna); });
  events.find(e => e.id === 'd1')._file = 'd1.json';   // no stamp: pending
  const cfg = replay(events, bundled, stamps, 'stamp', imports);
  assert.equal(cfg.validity.d1.status, 'pending');
  const w = { cfg, view: deriveAccess(cfg, imports, new Date(NOW)) };
  assert.match(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, /waiting for its sign-in check/);
});

// carried from the Task 6 review: tool decisions do not count under approvalMode "flow" or once sent to flow
const FLOW_ERR = 'approvals for this workflow are decided via Power Automate';
test('execute refuses tool decisions when the definition says flow', () => {
  const w = world([ev('m1', T(8, 30), 'settings_set', { key: 'approvalMode', value: 'flow' })]);
  assert.equal(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, FLOW_ERR);
});
test('execute refuses tool decisions on an item already sent to approvers', () => {
  const w = world([ev('f1', T(10), 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] })]);
  assert.equal(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, 'already sent to approvers');
});
test('replay: a tool decision under approvalMode flow is invalid/flow-mode (pinned definition version)', () => {
  const dec = ev('d1', T(11), 'decision_recorded', { itemKey: KEY, decision: 'approved', byId: 'p-marc' });
  // imported after the switch to flow: pinned to the flow version
  let c = replay([...base(), ev('m1', T(8, 30), 'settings_set', { key: 'approvalMode', value: 'flow' }), dec], bundled, {}, 'demo', imp(T(9)));
  assert.deepEqual([c.validity.d1.status, c.validity.d1.reason], ['invalid', 'flow-mode']);
  assert.equal((c.counted[KEY] || []).length, 0);
  // imported before the switch: the item still pins the tool version, the decision counts
  c = replay([...base(), ev('m1', T(10), 'settings_set', { key: 'approvalMode', value: 'flow' }), dec], bundled, {}, 'demo', imp(T(9)));
  assert.equal(c.validity.d1.status, 'valid');
  // plain tool mode stays valid
  c = replay([...base(), dec], bundled, {}, 'demo', imp());
  assert.equal(c.validity.d1.status, 'valid');
});
test('replay: a tool decision after a valid approval_requested is invalid/sent-to-flow', () => {
  const req = ev('f1', T(10), 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] });
  const dec = (id, at, by = 'marc') => ev(id, at, 'decision_recorded', { itemKey: KEY, decision: 'approved', byId: 'p-' + by });
  let c = replay([...base(), dec('d0', T(9, 30)), req], bundled, {}, 'demo', imp());
  assert.equal(c.validity.d0.status, 'valid');   // before the request
  c = replay([...base(), req, dec('d1', T(11), 'anna')], bundled, {}, 'demo', imp());
  assert.deepEqual([c.validity.d1.status, c.validity.d1.reason], ['invalid', 'sent-to-flow']);
  // an approval_requested still awaiting its stamp (pending) does not block (stamp mode, everything else stamped)
  const st = (e, email) => ({ eventId: e.id, fileName: e.id + '.json', createdBy: email, modifiedBy: email, created: e.at, modified: e.at, versionLabel: '1.0', stampedAt: e.at });
  const evs = [...base(), req, dec('d1', T(11), 'anna')];
  const stamps = { _bootstrap: { admins: [MAIL.anna] }, 'import-i1': st({ id: 'i1', at: T(9) }, MAIL.anna) };
  evs.forEach(e => { e._file = e.id + '.json'; if (e.id !== 'f1') stamps[e.id] = st(e, MAIL.anna); });
  c = replay(evs, bundled, stamps, 'stamp', [{ ...imp()[0], _file: 'i1.json' }]);
  assert.equal(c.validity.f1.status, 'pending');
  assert.equal(c.validity.d1.status, 'valid');   // Anna is admin, so her own import does not matter here
});
test('replay: the first valid approval_requested stays; a later pending or tampered one does not lift the block', () => {
  const st = (e, email, o = {}) => ({ eventId: e.id, fileName: e.id + '.json', createdBy: email, modifiedBy: email, created: e.at, modified: e.at, versionLabel: '1.0', stampedAt: e.at, ...o });
  const req = (id, at) => ev(id, at, 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] });
  const dec = ev('d1', T(11), 'decision_recorded', { itemKey: KEY, decision: 'approved', byId: 'p-marc' });
  for (const later of ['pending', 'tampered']) {
    const evs = [...base(), req('f1', T(10)), req('f2', T(10, 30)), dec];
    const stamps = { _bootstrap: { admins: [MAIL.anna] }, 'import-i1': st({ id: 'i1', at: T(9) }, MAIL.anna) };
    evs.forEach(e => { e._file = e.id + '.json'; if (e.id !== 'f2') stamps[e.id] = st(e, e.id === 'd1' ? MAIL.marc : MAIL.anna); });
    if (later === 'tampered') stamps.f2 = st(evs.find(e => e.id === 'f2'), MAIL.anna, { versionLabel: '2.0' });
    const c = replay(evs, bundled, stamps, 'stamp', [{ ...imp()[0], _file: 'i1.json' }]);
    assert.equal(c.validity.f1.status, 'valid', later);
    assert.equal(c.flow[KEY].requested.eventId, 'f1', later);
    assert.deepEqual([c.validity.d1.status, c.validity.d1.reason], ['invalid', 'sent-to-flow'], later);
  }
  // a valid request after a pending one takes its place
  const evs = [...base(), req('f1', T(10)), req('f2', T(10, 30))];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  evs.forEach(e => { e._file = e.id + '.json'; if (e.id !== 'f1') stamps[e.id] = st(e, MAIL.anna); });
  const c = replay(evs, bundled, stamps, 'stamp', []);
  assert.equal(c.flow[KEY].requested.eventId, 'f2');
});
test('replay: a flow response still counts under approvalMode flow', () => {
  const done = ev('c1', T(11), 'approval_completed', { itemKey: KEY, outcome: 'approved', responses: [{ email: MAIL.marc, response: 'Approve' }] });
  const c = replay([...base(), ev('m1', T(8, 30), 'settings_set', { key: 'approvalMode', value: 'flow' }), done], bundled, {}, 'demo', imp());
  assert.equal(c.counted[KEY].length, 1);
});

test('configuration by a non-admin fails, by an admin returns the event (stamp mode)', () => {
  const w = world([ev('pa', T(7, 29), 'person_upsert', { id: 'p-anna2', name: 'x', email: MAIL.anna, roles: ['admin'] })], { mode: 'stamp' });
  const cmd = { type: 'person_upsert', id: 'p-new', name: 'New One', email: 'new@example.com', roles: [] };
  assert.equal(run(w, actorOf('lea'), cmd).error, 'only admins may change the configuration');
  const r = run(w, { id: null, name: 'Anna Keller', email: MAIL.anna, kind: 'person' }, cmd);   // bootstrap e-mail
  assert.equal(r.events[0].type, 'person_upsert');
  assert.deepEqual(r.events[0].payload, { id: 'p-new', name: 'New One', email: 'new@example.com', roles: [] });
});
test('demo mode: any person may configure', () => {
  assert.equal(run(world(), actorOf('lea'), { type: 'settings_set', key: 'warnDays', value: 3 }).events[0].payload.value, 3);
});
test('configuration commands: one per event type, light validation', () => {
  const w = world(), a = actorOf('lea');
  const ok = [
    [{ type: 'workspace_initialized' }, {}],
    [{ type: 'settings_set', key: 'warnDays', value: 3 }, { key: 'warnDays', value: 3 }],
    [{ type: 'source_upsert', id: 's2', name: 'S2', kind: 'request' }, { id: 's2', name: 'S2', kind: 'request' }],
    [{ type: 'source_remove', id: 'portal' }, { id: 'portal' }],
    [{ type: 'person_remove', id: 'p-lea' }, { id: 'p-lea' }],
    [{ type: 'role_upsert', id: 'r-x', name: 'X' }, { id: 'r-x', name: 'X' }],
    [{ type: 'role_remove', id: 'r-lead' }, { id: 'r-lead' }],
    [{ type: 'alias_set', alias: 'a', canonical: 'b' }, { alias: 'a', canonical: 'b' }],
    [{ type: 'alias_remove', alias: 'a' }, { alias: 'a' }],
    [{ type: 'workflow_upsert', id: 'w1', name: 'W', origin: 'native', stages: [{ id: 's', required: 1 }] }, { id: 'w1', name: 'W', origin: 'native', stages: [{ id: 's', required: 1 }] }]
  ];
  for (const [cmd, payload] of ok) { const r = run(w, a, cmd); assert.equal(r.events[0].type, cmd.type); assert.deepEqual(r.events[0].payload, payload, cmd.type); }
  assert.match(run(w, a, { type: 'person_upsert', id: 'p-x' }).error, /name/);
  assert.match(run(w, a, { type: 'person_remove', id: 'p-nobody' }).error, /unknown person/);
  assert.match(run(w, a, { type: 'role_upsert', id: 'admin', name: 'Admin' }).error, /built-in/);
  assert.match(run(w, a, { type: 'alias_set', alias: 'a' }).error, /alias/);
  assert.match(run(w, a, { type: 'workflow_upsert', id: 'w1' }).error, /missing/);
  assert.match(run(w, a, { type: 'settings_set' }).error, /key/);
  assert.match(run(w, a, { type: 'frobnicate' }).error, /unknown command/);
});
test('setup may write the first configuration before anyone is an admin', () => {
  const w = world([], { mode: 'stamp' });
  const setupActor = { id: null, name: 'setup', email: null, kind: 'person' };
  assert.equal(execute(w, setupActor, { type: 'role_upsert', id: 'r-new', name: 'N' }, { ...opts, setup: true }).events[0].by, 'setup');
  assert.equal(run(w, actorOf('lea'), { type: 'role_upsert', id: 'r-new', name: 'N' }).error, 'only admins may change the configuration');
  // an empty workspace has nobody to check against: the first record may come from an actor without a person yet
  assert.equal(run(w, { id: null, name: 'unknown', email: null, kind: 'person' }, { type: 'person_upsert', id: 'p-first', name: 'First' }).events[0].type, 'person_upsert');
});

test('assign: known person, empty to unassign, unknown person and item refused', () => {
  const w = world();
  assert.deepEqual(run(w, actorOf('lea'), { type: 'assign', itemKey: KEY, personId: 'p-marc' }).events[0].payload, { itemKey: KEY, personId: 'p-marc' });
  assert.equal(run(w, actorOf('lea'), { type: 'assign', itemKey: KEY, personId: '' }).events[0].payload.personId, '');
  assert.equal(run(w, actorOf('lea'), { type: 'assign', itemKey: KEY, personId: 'p-nobody' }).error, 'unknown person');
  assert.equal(run(w, actorOf('lea'), { type: 'assign', itemKey: 'req:portal:NOPE', personId: 'p-marc' }).error, 'unknown item');
});
test('comment returns note_added; empty text and unknown item refused', () => {
  const w = world();
  assert.deepEqual(run(w, actorOf('lea'), { type: 'comment', itemKey: KEY, text: ' hi ' }).events[0].payload, { itemKey: KEY, text: 'hi' });
  assert.equal(run(w, actorOf('lea'), { type: 'comment', itemKey: KEY, text: '  ' }).error, 'write a note first');
  assert.equal(run(w, actorOf('lea'), { type: 'comment', itemKey: 'nope', text: 'x' }).error, 'unknown item');
});
test('send_to_flow returns approval_requested with approver e-mails; twice is refused', () => {
  const w = world();
  const r = run(w, actorOf('lea'), { type: 'send_to_flow', itemKey: KEY });
  const e = r.events[0];
  assert.equal(e.type, 'approval_requested');
  assert.equal(e.payload.itemKey, KEY);
  assert.deepEqual(e.payload.approverEmails.sort(), [MAIL.anna, MAIL.marc].sort());   // the requester is excluded
  assert.equal(e.payload.requestId, 'REQ-1'); assert.equal(e.payload.requiredApprovals, 1);
  const w2 = world([e]);
  assert.equal(run(w2, actorOf('lea'), { type: 'send_to_flow', itemKey: KEY }).error, 'already sent to approvers');
  assert.equal(run(world(), actorOf('lea'), { type: 'send_to_flow', itemKey: 'nope' }).error, 'unknown item');
});
test('import returns a snapshot with id, time and importer; a changed source is configuration', () => {
  const snap = { sourceId: 'portal', sourceName: 'Portal', kind: 'request', fileName: 'r.csv', rowCount: 1, records: [rec()] };
  const r = run(world(), actorOf('lea'), { type: 'import', snapshot: snap });
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.imports, [{ ...snap, id: r.imports[0].id, importedAt: NOW, importedBy: 'Lea Brunner' }]);
  assert.match(r.imports[0].id, /^new\d+$/);
  const src = { id: 'portal', name: 'Portal', kind: 'request', mapping: { account: 'A' } };
  const r2 = run(world(), actorOf('lea'), { type: 'import', snapshot: snap, source: src });
  assert.equal(r2.events[0].type, 'source_upsert');
  assert.equal(r2.imports.length, 1);
  const st = world([], { mode: 'stamp' });
  assert.equal(run(st, actorOf('lea'), { type: 'import', snapshot: snap, source: src }).error, 'only admins may change the configuration');
  assert.equal(run(world(), actorOf('lea'), { type: 'import', snapshot: { ...snap, sourceId: 'nope' } }).error, 'unknown source');
  assert.equal(run(world(), actorOf('lea'), { type: 'import', snapshot: { ...snap, records: null } }).error, 'import has no records');
});
test('execute never mutates the state it is given', () => {
  const w = world(), before = JSON.stringify([w.cfg, [...w.view.byKey.keys()]]);
  run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' });
  run(w, actorOf('lea'), { type: 'person_upsert', id: 'p-q', name: 'Q' });
  assert.equal(JSON.stringify([w.cfg, [...w.view.byKey.keys()]]), before);
});

// Task 9 carry items
import { executeAll, checkDecide } from '../../core/execute.js';
test('executeAll writes nothing when any command is refused (no partial configuration)', () => {
  const w = world([], { mode: 'stamp' });
  const good = { type: 'role_upsert', id: 'r-x', name: 'X' }, bad = { type: 'role_upsert', id: 'admin', name: 'Admin' };
  const anna = { id: null, name: 'Anna Keller', email: MAIL.anna, kind: 'person' };
  assert.deepEqual(executeAll(w, anna, [good, bad, good], opts), { error: 'the admin role is built-in', index: 1 });
  const ok = executeAll(w, anna, [good, { type: 'alias_set', alias: 'a', canonical: 'b' }], opts);
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.events.map(e => e.type), ['role_upsert', 'alias_set']);
  // not an admin: the first command already fails, nothing to write
  assert.equal(executeAll(w, actorOf('lea'), [good], opts).error, 'only admins may change the configuration');
});
test('a person holding a role needs an e-mail address', () => {
  assert.equal(run(world(), actorOf('anna'), { type: 'person_upsert', id: 'p-x', name: 'X', roles: ['r-lead'] }).error, 'a person holding a role needs an e-mail address');
  assert.equal(run(world(), actorOf('anna'), { type: 'person_upsert', id: 'p-x', name: 'X', roles: [] }).error, undefined);
  assert.equal(run(world(), actorOf('anna'), { type: 'person_upsert', id: 'p-x', name: 'X', email: 'x@example.com', roles: ['r-lead'] }).error, undefined);
});
test('checkDecide uses the approval mode of the pinned definition, like the decide command', () => {
  // imported before the switch to flow: still decided in the tool
  let w = world([ev('m1', T(10), 'settings_set', { key: 'approvalMode', value: 'flow' })], { imports: imp(T(9)) });
  let it = w.view.byKey.get(KEY);
  assert.deepEqual(checkDecide(w.cfg, it, 'p-marc', 'access-approvals', 'decide', NOW), { ok: true });
  assert.equal(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, undefined);
  // imported after the switch: flow mode
  w = world([ev('m1', T(8, 30), 'settings_set', { key: 'approvalMode', value: 'flow' })], { imports: imp(T(9)) });
  it = w.view.byKey.get(KEY);
  assert.equal(checkDecide(w.cfg, it, 'p-marc', 'access-approvals', 'decide', NOW).reason, 'flow-mode');
  assert.equal(run(w, actorOf('marc'), { type: 'decide', itemKey: KEY, decision: 'approved' }).error, 'approvals for this workflow are decided via Power Automate');
  // self and sent
  w = world();
  assert.deepEqual(checkDecide(w.cfg, w.view.byKey.get(KEY), 'p-paul', 'access-approvals', 'decide', NOW), { ok: false, reason: 'self', error: 'you cannot decide on your own request' });
  w = world([ev('f1', T(10), 'approval_requested', { itemKey: KEY, approverEmails: [MAIL.marc] })]);
  assert.equal(checkDecide(w.cfg, w.view.byKey.get(KEY), 'p-marc', 'access-approvals', 'decide', NOW).reason, 'sent-to-flow');
});

// Core fixes from Plans 1 and 3 (Plan 2, Task 5): F1 the workflow id comes from the item's source, F2 an agent's
// label names its principal, F3/F4 decide and send_to_flow guards, F5 a malformed stamp body is a bad stamp.
// TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { execute } from '../../core/execute.js';

const AA = JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'));
const COPY = { ...JSON.parse(JSON.stringify(AA)), id: 'aa-copy', name: 'Access Approvals (copy)' };
const bundled = [AA, COPY];
const NOW = '2026-03-10T12:00:00.000Z';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', paul: 'paul.huber@example.com' };
const NAME = { anna: 'Anna Keller', marc: 'Marc Weber', lea: 'Lea Brunner', paul: 'Paul Huber' };
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const ev = (id, at, type, payload, by = 'Anna Keller', extra = {}) => ({ id, at, type, by, payload, _file: id + '.json', ...extra });
const person = (id, roles, at) => ev('pe' + id, at, 'person_upsert', { id: 'p-' + id, name: NAME[id], email: MAIL[id], roles });
const grant = workflow => ({ workflow, stage: 'decide', match: { requestType: '*', platform: '*' } });
// r-aa grants only Access Approvals, r-copy only the copy; Marc holds both, Paul only the copy
const base = () => [
  ev('r1', T(7), 'role_upsert', { id: 'r-aa', name: 'AA lead', grants: [grant('access-approvals')] }),
  ev('r2', T(7, 1), 'role_upsert', { id: 'r-copy', name: 'Copy lead', grants: [grant('aa-copy')] }),
  person('anna', ['r-aa', 'importer'], T(7, 30)), person('marc', ['r-aa', 'r-copy'], T(7, 31)),
  person('lea', [], T(7, 32)), person('paul', ['r-copy'], T(7, 33)),
  ev('s1', T(8), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' }),
  ev('s2', T(8, 1), 'source_upsert', { id: 'copysrc', name: 'Copy portal', kind: 'request', workflow: 'aa-copy' })
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Nina Graf', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
const imports = () => [
  { id: 'i1', sourceId: 'portal', kind: 'request', importedAt: T(9), records: [rec()], _file: 'i1.json' },
  { id: 'i2', sourceId: 'copysrc', kind: 'request', importedAt: T(9, 1), records: [rec()], _file: 'i2.json' }
];
const KEY = 'req:portal:REQ-1', COPY_KEY = 'req:copysrc:REQ-1';
const content = x => { const { _file, ...rest } = x; return rest; };
const stampOf = (x, email, created, field, o = {}) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, ...(field ? { [field]: content(x) } : {}), ...o });
const signerOf = e => (e.type === 'decision_recorded' ? MAIL[e.payload.byId.slice(2)] : e.signer || MAIL.anna);

// mode 'stamp': every file stamped with its body by its signer (Anna unless stated), Anna is the bootstrap admin
function world(events = [], { mode = 'demo', stamps = {}, imps = imports() } = {}) {
  const all = [...base(), ...events];
  let st = {};
  if (mode === 'stamp') {
    st = { _bootstrap: { admins: [MAIL.anna] } };
    all.forEach(e => { st[e.id] = stampOf(e, signerOf(e), e.at, 'event'); });
    imps.forEach(i => { st['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt, 'import'); });
    Object.assign(st, stamps);
  }
  const cfg = replay(all.map(({ signer, ...e }) => e), bundled, st, mode, imps);
  return { cfg, view: deriveAccess(cfg, cfg.imports, new Date(NOW)) };
}
let n = 0;
const opts = { now: NOW, newId: () => 'new' + ++n };
const actor = id => ({ id: 'p-' + id, name: NAME[id], email: MAIL[id], kind: 'person' });
const decide = (id, at, who, itemKey) => ev(id, at, 'decision_recorded', { itemKey, decision: 'approved', comment: '', byId: 'p-' + who }, NAME[who]);

for (const mode of ['demo', 'stamp']) {
  test(`F1: a second mirrored workflow (${mode})`, () => {
    const { view } = world([], { mode });
    const copyItem = view.byKey.get(COPY_KEY), aaItem = view.byKey.get(KEY);
    assert.equal(copyItem.workflowId, 'aa-copy');
    assert.equal(aaItem.workflowId, 'access-approvals');
    assert.deepEqual(copyItem.roles.map(r => r.id), ['r-copy']);
    assert.deepEqual(aaItem.roles.map(r => r.id), ['r-aa']);
  });

  test(`F1: a decision on the copy's item counts against the copy's tally (${mode})`, () => {
    const { cfg, view } = world([decide('d1', T(11), 'paul', COPY_KEY)], { mode });
    assert.deepEqual(cfg.validity.d1, { status: 'valid' });
    const it = view.byKey.get(COPY_KEY);
    assert.equal(it.local.counted, 1);
    assert.equal(it.local.state, 'approved');
    assert.equal(view.byKey.get(KEY).local.state, 'none');
  });
}

test('F1: rotation and access items carry the workflow id of their source', () => {
  const evs = [ev('s3', T(8, 2), 'source_upsert', { id: 'rot', name: 'Rotation', kind: 'rotation' }),
    ev('s4', T(8, 3), 'source_upsert', { id: 'acc', name: 'Access', kind: 'access', workflow: 'aa-copy' })];
  const imps = [...imports(),
    { id: 'i3', sourceId: 'rot', kind: 'rotation', importedAt: T(9, 2), records: [{ account: '@a', platform: 'X', lastRotated: '2026-01-01' }], _file: 'i3.json' },
    { id: 'i4', sourceId: 'acc', kind: 'access', importedAt: T(9, 3), records: [{ person: 'Nina Graf', account: '@a', platform: 'X', accessRole: 'Editor' }], _file: 'i4.json' }];
  const { view } = world(evs, { imps });
  assert.equal(view.rotations[0].workflowId, 'access-approvals');
  assert.equal(view.access[0].workflowId, 'aa-copy');
});

test('F1: execute decides an item of the copy in the copy\'s workflow', () => {
  const r = execute(world(), actor('paul'), { type: 'decide', itemKey: COPY_KEY, decision: 'approved' }, opts);
  assert.equal(r.error, undefined);
  assert.equal(r.events[0].payload.workflow, 'aa-copy');
  // Paul holds no Access Approvals grant
  assert.deepEqual(execute(world(), actor('paul'), { type: 'decide', itemKey: KEY, decision: 'approved' }, opts), { error: 'you do not hold a role that may decide here' });
});

// F2: an agent writes for its principal; the stamp is the principal's sign-in
const agentNote = (id, forId) => ev(id, T(12), 'note_added', { itemKey: KEY, text: 'draft' }, 'Drafting agent (for Lea Brunner)', { actor: { kind: 'agent', for: forId } });

test('agent label matches its principal', () => {
  const { cfg } = world([{ ...agentNote('n1', 'p-lea'), signer: MAIL.lea }], { mode: 'stamp' });
  assert.equal(cfg.identity.n1.status, 'verified');
  assert.equal(cfg.identity.n1.personId, 'p-lea');
  assert.equal(cfg.identity.n1.labelMismatch, false);
});

test('actor.for that is not the signer keeps the badge', () => {
  const { cfg } = world([{ ...agentNote('n1', 'p-lea'), signer: MAIL.marc }], { mode: 'stamp' });
  assert.equal(cfg.identity.n1.personId, 'p-marc');
  assert.equal(cfg.identity.n1.labelMismatch, true);
});

test('F2: actor.for naming nobody, a label not naming the principal, or a non-agent actor keeps the badge', () => {
  const cases = [
    { ...agentNote('n1', 'p-nobody'), signer: MAIL.lea },
    { ...agentNote('n1', 'p-lea'), by: 'Marc Weber', signer: MAIL.lea },
    { ...agentNote('n1', 'p-lea'), actor: { kind: 'person', for: 'p-lea' }, signer: MAIL.lea }
  ];
  for (const e of cases) assert.equal(world([e], { mode: 'stamp' }).cfg.identity.n1.labelMismatch, true, JSON.stringify(e.actor) + ' ' + e.by);
});

test('F2: actor never changes who counts: a decision is counted for the signer', () => {
  const d = { ...decide('d1', T(11), 'marc', KEY), by: 'Drafting agent (for Marc Weber)', actor: { kind: 'agent', for: 'p-marc' }, signer: MAIL.marc };
  const { cfg } = world([d], { mode: 'stamp' });
  assert.deepEqual(cfg.validity.d1, { status: 'valid' });
  assert.equal(cfg.counted[KEY][0].byId, 'p-marc');
  // the same label and actor signed by Lea (no role): counted for nobody, the badge stays
  const forged = { ...d, signer: undefined, payload: { ...d.payload, byId: 'p-lea' } };
  const r = world([forged], { mode: 'stamp' }).cfg;
  assert.deepEqual(r.validity.d1, { status: 'invalid', reason: 'no-role' });
  assert.equal(r.identity.d1.labelMismatch, true);
  assert.equal(r.counted[KEY], undefined);
});

test('F3: decide with another workflow than the item\'s is refused', () => {
  assert.deepEqual(execute(world(), actor('marc'), { type: 'decide', itemKey: KEY, workflow: 'other', decision: 'approved' }, opts), { error: 'this item belongs to another workflow' });
  assert.deepEqual(execute(world(), actor('marc'), { type: 'decide', itemKey: COPY_KEY, workflow: 'access-approvals', decision: 'approved' }, opts), { error: 'this item belongs to another workflow' });
  assert.equal(execute(world(), actor('marc'), { type: 'decide', itemKey: KEY, workflow: 'access-approvals', decision: 'approved' }, opts).error, undefined);
});

test('F4: send_to_flow on a decided request is refused', () => {
  const approved = world([decide('d1', T(11), 'marc', KEY)]);
  assert.equal(approved.view.byKey.get(KEY).local.state, 'approved');
  assert.deepEqual(execute(approved, actor('anna'), { type: 'send_to_flow', itemKey: KEY }, opts), { error: 'this request is already decided' });
  const rejected = world([{ ...decide('d1', T(11), 'marc', KEY), payload: { itemKey: KEY, decision: 'rejected', comment: '', byId: 'p-marc' } }]);
  assert.equal(rejected.view.byKey.get(KEY).local.state, 'rejected');
  assert.deepEqual(execute(rejected, actor('anna'), { type: 'send_to_flow', itemKey: KEY }, opts), { error: 'this request is already decided' });
});

// F5: the stamp's `event` / `import` key is present but not a usable body
const BAD = [[], { id: 'other' }, 'text', null, 7];

test('F5: a stamp with a malformed event body makes the event invalid/bad-stamp', () => {
  const d = decide('d1', T(11), 'marc', KEY);
  for (const body of BAD) {
    const good = stampOf(d, MAIL.marc, d.at, 'event');
    const { cfg, view } = world([d], { mode: 'stamp', stamps: { d1: { ...good, event: body } } });
    assert.deepEqual(cfg.validity.d1, { status: 'invalid', reason: 'bad-stamp' }, JSON.stringify(body));
    assert.equal(cfg.counted[KEY], undefined);
    assert.equal(view.byKey.get(KEY).local.state, 'none');
  }
});

test('F5: a malformed body never falls back to the file, for configuration too', () => {
  const rev = person('marc', [], T(10));
  const d = decide('d1', T(11), 'marc', KEY);
  const { cfg } = world([{ ...rev, id: 'rev', _file: 'rev.json' }, d], { mode: 'stamp', stamps: { rev: { ...stampOf({ ...rev, id: 'rev', _file: 'rev.json' }, MAIL.anna, T(10)), event: [] } } });
  assert.deepEqual(cfg.validity.rev, { status: 'invalid', reason: 'bad-stamp' });
  assert.deepEqual(cfg.people['p-marc'].roles, ['r-aa', 'r-copy']);
});

test('F5: a note with a bad stamp has no effect', () => {
  const note = ev('n1', T(12), 'note_added', { itemKey: KEY, text: 'hi' });
  const { cfg } = world([note], { mode: 'stamp', stamps: { n1: { ...stampOf(note, MAIL.anna, T(12)), event: [] } } });
  assert.deepEqual(cfg.validity.n1, { status: 'invalid', reason: 'bad-stamp' });
  assert.equal(cfg.notes[KEY], undefined);
});

test('F5: a stamp without the event key keeps the body-less (legacy) rules', () => {
  const d = decide('d1', T(11), 'marc', KEY);
  const { cfg } = world([d], { mode: 'stamp', stamps: { d1: stampOf(d, MAIL.marc, d.at) } });
  assert.deepEqual(cfg.validity.d1, { status: 'valid' });
});

test('F5: an import whose stamp has a malformed body is not trusted and blocks its source', () => {
  for (const body of BAD) {
    // i5 closes the request after i1; a bad stamp on it must not let decisions fall back to i1
    const imps = [...imports(), { id: 'i5', sourceId: 'portal', kind: 'request', importedAt: T(10), records: [rec({ status: 'approved' })], _file: 'i5.json' }];
    const good = stampOf(imps[2], MAIL.anna, T(10), 'import');
    const { cfg } = world([decide('d1', T(11), 'marc', KEY)], { mode: 'stamp', imps, stamps: { 'import-i5': { ...good, import: body } } });
    assert.equal(cfg.importTrust.i5.status, 'invalid', JSON.stringify(body));
    assert.equal(cfg.importTrust.i5.reason, 'bad-stamp');
    assert.deepEqual(cfg.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
    // the other source is untouched
    assert.equal(cfg.importTrust.i2.status, 'verified');
  }
});

test('F5: an import stamp without the import key keeps the body-less (legacy) rules', () => {
  const imps = imports();
  const { cfg } = world([decide('d1', T(11), 'marc', KEY)], { mode: 'stamp', stamps: { 'import-i1': stampOf(imps[0], MAIL.anna, T(9)) } });
  assert.equal(cfg.importTrust.i1.status, 'verified');
  assert.deepEqual(cfg.validity.d1, { status: 'valid' });
});

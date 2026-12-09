// Ruling R13: the stamp carries the content. TZ=UTC comes from the npm script "test:core".
// Any member can copy, edit, replace or delete files in events/ and imports/. The identity stamp flow copies the
// parsed file into the protected stamp when the file is created (`event` / `import`) and never changes it later, so
// none of those actions can undo a revocation, a rejection or a closing import. Also: ids and records that would
// crash replay (I2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-10T12:00:00Z');
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', jon: 'jon.meier@example.com', paul: 'paul.huber@example.com' };
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

// an event as FolderStore reads it (`_file` = real file name); `signer` = who uploaded it (test only)
const ev = (id, at, type, payload, signer) => ({ id, at, type, by: 'X', payload, _file: id + '.json', signer });
const content = x => { const { _file, signer, ...rest } = x; return rest; };
// what the flow writes on create: the parsed file as `event` / `import`, plus the SharePoint item id
const stampFor = (x, email, created, field = 'event', o = {}) => ({ eventId: x.id, fileName: x._file, itemId: 'item-' + x.id, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, [field]: content(x), ...o });
// what the flow's update branch makes of it: only modifiedBy, modified, versionLabel (and replaced) change
const touched = (st, email, o = {}) => ({ ...st, modifiedBy: email, modified: T(23), versionLabel: '2.0', ...o });

const person = (id, roles, at, eid = 'p' + id) => ev(eid, at, 'person_upsert', { id, name: id, email: MAIL[id], roles }, 'anna');
const base = () => [
  person('anna', ['rlead', 'importer'], T(7, 30)),   // Anna signs the imports (R14)
  ev('r1', T(8), 'role_upsert', { id: 'rlead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }, 'anna'),
  person('marc', ['rlead'], T(8, 10)), person('jon', ['rlead'], T(8, 12)), person('paul', [], T(8, 13)),
  ev('s1', T(8, 20), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' }, 'anna')
];
const rec = status => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New', requestedFor: 'paul', requestedBy: 'nina', status });
const imp = (id, at, status, file = id + '.json', sourceId = 'portal') => ({ id, sourceId, kind: 'request', importedAt: at, records: [rec(status)], _file: file });
const I1 = imp('i1', T(9), 'pending');
const decide = (id, at, who, decision = 'approved') => ev(id, at, 'decision_recorded', { itemKey: KEY, decision, comment: '', byId: who }, who);

// every event and import is stamped with its body at creation (`created` = its own time); `files` = what is on
// disk (default: every event and import), `stamps` overrides single stamps
function run(events, { imports = [I1], files, importFiles, stamps = {}, legacy = false } = {}) {
  const all = [...base(), ...events];
  const st = { _bootstrap: { admins: [MAIL.anna] } };
  const strip = s => { if (legacy) { delete s.event; delete s.import; delete s.itemId; } return s; };
  all.forEach(e => { st[e.id] = strip(stampFor(e, MAIL[e.signer], e.at)); });
  imports.forEach(i => { st['import-' + i.id] = strip(stampFor(i, MAIL.anna, i.importedAt, 'import')); });
  Object.assign(st, stamps);
  const onDisk = files ? [...base(), ...files] : all;
  const shown = importFiles || imports;
  const state = replay(onDisk, bundled, st, 'stamp', shown);
  return { state, st, item: deriveAccess(state, state.imports, NOW).byKey.get(KEY) };
}

// Anna revokes Marc's role, then Marc approves: the revocation must hold whatever Marc does to its file
const rev = person('marc', [], T(10), 'rev');
const dm = decide('dm', T(11), 'marc');

test('baseline: the revocation counts, Marc\'s later approval is invalid/no-role', () => {
  const { state, item } = run([rev, dm]);
  assert.deepEqual(state.validity.rev, { status: 'valid' });
  assert.deepEqual(state.people.marc.roles, []);
  assert.deepEqual(state.validity.dm, { status: 'invalid', reason: 'no-role' });
  assert.equal(item.local.state, 'none');
});

test('C1 copy: a file reusing the revocation id under another name is conflict and undoes nothing', () => {
  const copy = { ...rev, _file: '2026-03-01T12-00-00-000Z_marc_rev.json', payload: { id: 'zz', name: 'junk', roles: [] }, signer: 'marc' };
  for (const files of [[rev, dm, copy], [copy, dm, rev]]) {
    const { state, item } = run([rev, dm], { files });
    assert.deepEqual(state.validity.rev, { status: 'valid' });
    assert.deepEqual(state.people.marc.roles, []);
    assert.equal(state.people.zz, undefined);
    assert.deepEqual(state.validity.dm, { status: 'invalid', reason: 'no-role' });
    assert.deepEqual(state.copies, [{ kind: 'event', id: 'rev', file: copy._file }]);
    assert.equal(item.local.state, 'none');
  }
});

test('C1 edit: changing the revocation file is shown as changed, the original keeps its effect', () => {
  const edited = { ...rev, payload: { id: 'marc', name: 'marc', email: MAIL.marc, roles: ['rlead'] } };
  const { state, st, item } = run([rev, dm], { files: [edited, dm], stamps: {} });
  const s2 = run([rev, dm], { files: [edited, dm], stamps: { rev: touched(st.rev, MAIL.marc) } });
  for (const r of [{ state, item }, s2]) {
    assert.deepEqual(r.state.validity.rev, { status: 'valid' });
    assert.deepEqual(r.state.people.marc.roles, []);
    assert.deepEqual(r.state.validity.dm, { status: 'invalid', reason: 'no-role' });
    assert.equal(r.item.local.state, 'none');
  }
  assert.equal(s2.state.identity.rev.status, 'verified');
  assert.equal(s2.state.identity.rev.changed, true);
  assert.equal(s2.state.identity.rev.email, MAIL.anna);
  assert.deepEqual(s2.state.bodies.rev.payload.roles, []);
});

test('C1/I1 delete and re-create under the same name: replaced, the original keeps its effect', () => {
  const recreated = { ...rev, payload: { id: 'marc', name: 'marc', email: MAIL.marc, roles: ['rlead'] } };
  const { st } = run([rev, dm]);
  const r = run([rev, dm], { files: [recreated, dm], stamps: { rev: { ...st.rev, modifiedBy: MAIL.marc, replaced: true } } });
  assert.equal(r.state.identity.rev.changed, true);
  assert.deepEqual(r.state.people.marc.roles, []);
  assert.deepEqual(r.state.validity.dm, { status: 'invalid', reason: 'no-role' });
});

test('C1 delete: the revocation still counts from its stamp; the missing file is listed', () => {
  const { state, item } = run([rev, dm], { files: [dm] });
  assert.deepEqual(state.validity.rev, { status: 'valid' });
  assert.deepEqual(state.people.marc.roles, []);
  assert.deepEqual(state.validity.dm, { status: 'invalid', reason: 'no-role' });
  assert.equal(item.local.state, 'none');
  assert.deepEqual(state.invalid.filter(x => x.type === 'deleted'), [{ eventId: 'rev', type: 'deleted', errors: ['event file missing'], stillCounts: true }]);
});

test('C1 rejection: copying, editing or deleting Jon\'s rejection never reopens the request', () => {
  const dj = decide('dj', T(10), 'jon', 'rejected');
  const base0 = run([dj, dm]);
  assert.deepEqual(base0.state.validity.dm, { status: 'invalid', reason: 'item-closed' });
  const copy = { ...dj, _file: 'other.json', payload: { ...dj.payload, decision: 'approved' } };
  const edited = { ...dj, payload: { ...dj.payload, itemKey: 'req:portal:NOPE' } };
  const cases = [
    run([dj, dm], { files: [dj, dm, copy] }),
    run([dj, dm], { files: [edited, dm], stamps: { dj: touched(base0.st.dj, MAIL.marc) } }),
    run([dj, dm], { files: [dm] })
  ];
  for (const r of cases) {
    assert.deepEqual(r.state.validity.dj, { status: 'valid' });
    assert.deepEqual(r.state.validity.dm, { status: 'invalid', reason: 'item-closed' });
    assert.equal(r.item.local.state, 'rejected');
  }
});

// the second import closes the request; Marc's later approval must stay item-closed
const I2 = imp('i2', T(10), 'rejected');

test('C1 imports: copying, editing or deleting the closing import never falls back to the open one', () => {
  const b = run([dm], { imports: [I1, I2] });
  assert.deepEqual(b.state.validity.dm, { status: 'invalid', reason: 'item-closed' });
  const cases = {
    'copy in another source folder': run([dm], { imports: [I1, I2], importFiles: [I1, I2, { ...I2, sourceId: 'zzz' }] }),
    'copy under another name': run([dm], { imports: [I1, I2], importFiles: [I1, I2, imp('i2', T(10), 'pending', 'copy.json')] }),
    'edited': run([dm], { imports: [I1, I2], importFiles: [I1, { ...I2, records: [rec('pending')] }], stamps: { 'import-i2': touched(b.st['import-i2'], MAIL.marc) } }),
    'deleted': run([dm], { imports: [I1, I2], importFiles: [I1] })
  };
  for (const [name, r] of Object.entries(cases)) {
    assert.deepEqual(r.state.validity.dm, { status: 'invalid', reason: 'item-closed' }, name);
    assert.equal(r.state.importTrust.i2.status, 'verified', name);
    // the display uses the stamp's content too
    assert.equal(r.item.status, 'rejected', name);
  }
  assert.equal(cases.edited.state.importTrust.i2.changed, true);
  assert.deepEqual(cases['copy under another name'].state.copies, [{ kind: 'import', id: 'i2', file: 'copy.json' }]);
  assert.deepEqual(cases.deleted.state.invalid.filter(x => x.type === 'deleted-import'), [{ eventId: 'i2', type: 'deleted-import', errors: ['import file missing'], stillCounts: true }]);
});

test('older stamps without a body: a newer import that is tampered, conflict or missing blocks the fall back (untrusted-item)', () => {
  const b = run([dm], { imports: [I1, I2], legacy: true });
  assert.deepEqual(b.state.validity.dm, { status: 'invalid', reason: 'item-closed' });
  const tampered = run([dm], { imports: [I1, I2], legacy: true, stamps: { 'import-i2': touched(b.st['import-i2'], MAIL.marc) } });
  assert.equal(tampered.state.importTrust.i2.status, 'tampered');
  assert.deepEqual(tampered.state.validity.dm, { status: 'invalid', reason: 'untrusted-item' });
  const twin = run([dm], { imports: [I1, I2], importFiles: [I1, I2, { ...I2, sourceId: 'zzz' }], legacy: true });
  assert.equal(twin.state.importTrust.i2.status, 'conflict');
  assert.deepEqual(twin.state.validity.dm, { status: 'invalid', reason: 'untrusted-item' });
  const gone = run([dm], { imports: [I1, I2], importFiles: [I1], legacy: true });
  assert.deepEqual(gone.state.validity.dm, { status: 'invalid', reason: 'untrusted-item' });
  // a blocked import after the decision changes nothing
  const later = run([decide('dm', T(9, 30), 'marc')], { imports: [I1, I2], importFiles: [I1], legacy: true });
  assert.deepEqual(later.state.validity.dm, { status: 'valid' });
});

test('older stamps without a body keep the old rules: an edited file is tampered and does not count', () => {
  const { st } = run([rev, dm], { legacy: true });
  const r = run([rev, dm], { legacy: true, stamps: { rev: touched(st.rev, MAIL.marc) } });
  assert.deepEqual(r.state.validity.rev, { status: 'tampered' });
  assert.equal(r.state.identity.rev.changed, undefined);
});

test('the file content is ignored when the stamp carries a body', () => {
  const forged = { ...rev, payload: { id: 'marc', name: 'marc', email: MAIL.marc, roles: ['rlead', 'admin'] } };
  // even with an untouched stamp (e.g. the file was swapped before the flow's update ran), the body decides
  const { state } = run([rev, dm], { files: [forged, dm] });
  assert.deepEqual(state.people.marc.roles, []);
});

test('a stamp body whose id differs from the stamp key is ignored (bad stamp): the file decides under the old rules', () => {
  const { st } = run([rev, dm]);
  const bad = { ...st.rev, event: { ...st.rev.event, id: 'other' } };
  const kept = run([rev, dm], { stamps: { rev: bad } });
  assert.deepEqual(kept.state.validity.rev, { status: 'valid' });
  assert.equal(kept.state.bodies.rev, undefined);
  const gone = run([rev, dm], { files: [dm], stamps: { rev: bad } });
  assert.equal(gone.state.validity.rev, undefined);
  assert.deepEqual(gone.state.validity.dm, { status: 'valid' });
  assert.deepEqual(gone.state.invalid.find(x => x.type === 'deleted'), { eventId: 'rev', type: 'deleted', errors: ['event file missing'] });
});

test('a bodied stamp without a readable `created` is still tampered', () => {
  const { st } = run([rev, dm]);
  const r = run([rev, dm], { stamps: { rev: { ...st.rev, created: 'soon' } } });
  assert.deepEqual(r.state.validity.rev, { status: 'tampered' });
  assert.deepEqual(r.state.people.marc.roles, ['rlead']);
});

test('a file without stamp stays pending, also with a body-carrying stamp format', () => {
  const { st } = run([rev, dm]);
  const { rev: _drop, ...rest } = st;
  const state = replay([...base(), rev, dm], bundled, rest, 'stamp', [I1]);
  assert.deepEqual(state.validity.rev, { status: 'pending' });
});

test('I2: events without id or with an unexpected id are invalid/bad-id and never crash replay', () => {
  assert.doesNotThrow(() => replay([{ at: 'x', _file: 'a.json' }, { at: 'x', _file: 'b.json' }], [], {}, 'stamp', []));
  const s = replay([{ id: 5, at: 'x', type: 'note_added', payload: {} }, { id: 'abc', at: 'x', type: 'note_added', payload: {} }, { id: 'A-1', at: 'x', type: 'note_added', payload: { itemKey: 'k', text: 't' } }, null], [], {}, 'demo', []);
  assert.deepEqual(s.validity['A-1'], { status: 'invalid', reason: 'bad-id' });
  assert.equal(s.identity['5'].status, 'demo');
  assert.equal(s.notes.k, undefined);
  const noId = replay([{ at: 'x', type: 'decision_recorded', payload: {} }], [], {}, 'stamp', []);
  assert.deepEqual(noId.invalid.map(x => x.reason), ['bad-id']);
});

test('I2: imports whose records are not an array of objects never crash replay or deriveAccess', () => {
  const src = ev('s1', T(8, 20), 'source_upsert', { id: 's', name: 'S', kind: 'request' }, 'anna');
  const bad = [{ id: 'i', sourceId: 's', importedAt: T(9), records: 'zz' }, { id: 'j', sourceId: 's', importedAt: T(10), records: [null, 3] }];
  const d = ev('d1', T(11), 'decision_recorded', { itemKey: 'req:s:R', decision: 'approved' }, 'anna');
  const state = replay([src, d], bundled, {}, 'demo', bad);
  assert.doesNotThrow(() => deriveAccess(state, bad, NOW));
  assert.deepEqual(deriveAccess(state, bad, NOW).requests, []);
  assert.doesNotThrow(() => deriveAccess(state, [{ id: 'k', sourceId: 's', importedAt: T(9) }], NOW));
});

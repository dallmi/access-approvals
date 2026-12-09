// The Importer role (rule R14, spec 10). Only an import signed by a person holding the built-in role `importer`
// at the import's rule time is trusted; others are ignored (not blocking) and listed in State.otherImports, with
// every other import that is not admitted (final review I1).
// Demo mode has no sign-in and ignores the rule. TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { execute } from '../../core/execute.js';
import { IMPORTER_ROLE, builtInImporterRole, isImporter } from '../../core/rules.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = '2026-03-10T12:00:00.000Z';
const KEY = 'req:portal:REQ-1';
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', paul: 'paul.huber@example.com' };
const NAME = { anna: 'Anna Keller', marc: 'Marc Weber', lea: 'Lea Brunner', paul: 'Paul Huber' };
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const ev = (id, at, type, payload, by = 'Anna Keller') => ({ id, at, type, by, payload, _file: id + '.json' });
const person = (id, roles, at, evId = 'pe' + id) => ev(evId, at, 'person_upsert', { id: 'p-' + id, name: NAME[id], email: MAIL[id], roles });
const base = () => [
  ev('r1', T(7), 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  person('anna', ['r-lead'], T(7, 30)), person('marc', ['r-lead', 'importer'], T(7, 31)),
  person('lea', [], T(7, 32)), person('paul', ['r-lead'], T(7, 33)),
  ev('s1', T(8), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (o = {}) => ({ requestId: 'REQ-1', account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Nina Graf', requestedBy: 'Nina Graf', requestedAt: '2026-02-28', status: 'pending', ...o });
// `by` = who signs the import: its stamp (stamp mode) or `account` (author mode)
const imp = (id, at, by, records = [rec()]) => ({ id, sourceId: 'portal', kind: 'request', importedAt: at, records, _file: id + '.json', by });
const decide = (id, at, who) => ev(id, at, 'decision_recorded', { itemKey: KEY, decision: 'approved', comment: '', byId: 'p-' + who }, NAME[who]);
const stampOf = (x, email, created) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created });

// stamp mode: Anna is the bootstrap admin and signs the configuration; a decision is signed by its decider
function run(events, imports, mode = 'stamp') {
  const all = [...base(), ...events];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  all.forEach(e => { stamps[e.id] = stampOf(e, e.type === 'decision_recorded' ? MAIL[e.payload.byId.slice(2)] : MAIL.anna, e.at); });
  imports.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL[i.by], i.importedAt); });
  const files = imports.map(({ by, ...i }) => (mode === 'author' ? { ...i, account: MAIL[by] } : i));
  const evs = mode === 'author' ? all.map(e => ({ ...e, account: e.type === 'decision_recorded' ? MAIL[e.payload.byId.slice(2)] : MAIL.anna })) : all;
  return replay(evs, bundled, mode === 'stamp' ? stamps : {}, mode, files);
}

test('isImporter: a person holding importer, matched by lower-cased e-mail', () => {
  const c = run([], []);
  assert.equal(IMPORTER_ROLE, 'importer');
  assert.deepEqual(builtInImporterRole(), { id: 'importer', name: 'Importer', description: 'May import exports from source tools', builtIn: true, grants: [] });
  assert.deepEqual(c.roles.importer, builtInImporterRole());
  assert.equal(isImporter(c, MAIL.marc, T(9)), true);
  assert.equal(isImporter(c, ' MARC.WEBER@example.com ', T(9)), true);
  assert.equal(isImporter(c, MAIL.lea, T(9)), false);
  assert.equal(isImporter(c, MAIL.anna, T(9)), false);   // admin does not imply Importer
  assert.equal(isImporter(c, '', T(9)), false);
});

test('R14: an import by an Importer is trusted', () => {
  const c = run([decide('d1', T(11), 'paul')], [imp('i1', T(9), 'marc')]);
  assert.equal(c.importTrust.i1.status, 'verified');
  assert.deepEqual(c.validity.d1, { status: 'valid' });
});

test('R14: an import by a non-Importer is ignored, not blocking', () => {
  const marc = imp('i1', T(9), 'marc');
  const lea = imp('i2', T(10), 'lea', [rec({ requestId: 'REQ-2' })]);   // trusted, it would make REQ-1 unknown
  const c = run([decide('d1', T(11), 'paul')], [marc, lea]);
  assert.deepEqual(c.validity.d1, { status: 'valid' });   // judged against Marc's import
  assert.deepEqual(c.importTrust.i2, { status: 'invalid', reason: 'not-importer', email: MAIL.lea, time: T(10) });
  assert.equal(c.imports.some(i => i.id === 'i2'), false);
  assert.equal(c.imports.some(i => i.id === 'i1'), true);
  assert.deepEqual(c.otherImports.map(i => i.id), ['i2']);
  // the lists show only what an Importer brought in
  assert.equal(deriveAccess(c, c.imports, new Date(NOW)).byKey.has('req:portal:REQ-2'), false);
});

test('R14: grant after the import does not trust it', () => {
  const c = run([person('lea', ['importer'], T(10), 'pelea2'), decide('d1', T(11), 'paul')], [imp('i1', T(9), 'lea')]);
  assert.equal(c.importTrust.i1.reason, 'not-importer');
  assert.deepEqual(c.validity.d1, { status: 'invalid', reason: 'untrusted-item' });
});

test('R14: revoke after the import keeps it', () => {
  const c = run([person('marc', ['r-lead'], T(10), 'pemarc2'), decide('d1', T(11), 'paul')], [imp('i1', T(9), 'marc')]);
  assert.equal(c.importTrust.i1.status, 'verified');
  assert.deepEqual(c.validity.d1, { status: 'valid' });
});

test('R14: an import at the same rule time as the grant is judged before it', () => {
  const c = run([person('lea', ['importer'], T(9), 'pelea2'), decide('d1', T(11), 'paul')], [imp('i1', T(9), 'lea')]);
  assert.equal(c.importTrust.i1.reason, 'not-importer');
});

test('R14: author mode applies the rule at importedAt', () => {
  const ok = run([decide('d1', T(11), 'paul')], [imp('i1', T(9), 'marc')], 'author');
  assert.deepEqual(ok.validity.d1, { status: 'valid' });
  const no = run([decide('d1', T(11), 'paul')], [imp('i1', T(9), 'lea')], 'author');
  assert.deepEqual(no.importTrust.i1, { status: 'invalid', reason: 'not-importer', email: MAIL.lea, time: T(9) });
  assert.deepEqual(no.otherImports.map(i => i.id), ['i1']);
  assert.deepEqual(no.imports, []);
});

test('R14: demo mode ignores the rule', () => {
  const c = run([decide('d1', T(11), 'paul')], [imp('i1', T(9), 'lea')], 'demo');
  assert.deepEqual(c.validity.d1, { status: 'valid' });
  assert.equal(c.importTrust.i1.status, 'demo');
  assert.deepEqual(c.otherImports, []);
  assert.equal(c.imports.length, 1);
});

test('R14: importer is built-in', () => {
  const w = { cfg: run([], []), view: null };
  const anna = { id: 'p-anna', name: 'Anna Keller', email: MAIL.anna, kind: 'person' };
  const opts = { now: NOW, newId: () => 'x1' };
  assert.deepEqual(execute(w, anna, { type: 'role_upsert', id: 'importer', name: 'Mine' }, opts), { error: 'the importer role is built-in' });
  assert.deepEqual(execute(w, anna, { type: 'role_remove', id: 'importer' }, opts), { error: 'the importer role is built-in' });
  const c = run([ev('r9', T(10), 'role_upsert', { id: 'importer', name: 'Mine', grants: [] }), ev('r10', T(10, 1), 'role_remove', { id: 'importer' })], []);
  assert.deepEqual(c.validity.r9, { status: 'invalid', reason: 'built-in' });
  assert.deepEqual(c.validity.r10, { status: 'invalid', reason: 'built-in' });
  assert.deepEqual(c.roles.importer, builtInImporterRole());
});

test('execute: only Importers may import', () => {
  const snap = { sourceId: 'portal', sourceName: 'Portal', kind: 'request', fileName: 'r.csv', rowCount: 1, records: [rec()] };
  const opts = { now: NOW, newId: () => 'x1' };
  const actor = id => ({ id: 'p-' + id, name: NAME[id], email: MAIL[id], kind: 'person' });
  const stamp = { cfg: run([], []), view: null };
  assert.deepEqual(execute(stamp, actor('lea'), { type: 'import', snapshot: snap }, opts), { error: 'only Importers may import' });
  assert.deepEqual(execute(stamp, actor('anna'), { type: 'import', snapshot: snap }, opts), { error: 'only Importers may import' });
  assert.equal(execute(stamp, actor('marc'), { type: 'import', snapshot: snap }, opts).imports[0].importedBy, 'Marc Weber');
  // a new source needs admin as well: an Importer who is no admin is refused
  assert.deepEqual(execute(stamp, actor('marc'), { type: 'import', snapshot: snap, source: { id: 'portal', name: 'P', kind: 'request' } }, opts), { error: 'only admins may change the configuration' });
  const demo = { cfg: run([], [], 'demo'), view: null };
  assert.equal(execute(demo, actor('lea'), { type: 'import', snapshot: snap }, opts).imports.length, 1);
  // the set-up routine imports before anyone holds a role
  assert.equal(execute(stamp, actor('lea'), { type: 'import', snapshot: snap }, { ...opts, setup: true }).imports.length, 1);
});

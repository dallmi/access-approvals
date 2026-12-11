// Source kind `directory`: the people directory from the monthly HR export (GPN -> person).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { gpnKey, directoryOf } from '../../core/directory.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-12-14T07:00:00.000Z');
const ANNA = 'anna.keller@example.com';
const T0 = '2026-01-01T07:00:00.000Z';
const ev = (id, at, type, payload) => ({ id, at, type, by: 'Anna Keller', payload, _file: id + '.json' });
const stampOf = (x, created) => ({ eventId: x.id, fileName: x._file, createdBy: ANNA, modifiedBy: ANNA, created, modified: created, versionLabel: '1.0', stampedAt: created });
const events = [
  ev('r1', T0, 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  ev('pe1', '2026-01-01T07:30:00.000Z', 'person_upsert', { id: 'p-anna', name: 'Anna Keller', email: ANNA, roles: ['r-lead', 'importer'] }),
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'hr', name: 'HR', kind: 'directory' }),
  ev('s2', '2026-01-01T08:01:00.000Z', 'source_upsert', { id: 'hr2', name: 'HR 2', kind: 'directory' }),
  ev('s3', '2026-01-01T08:02:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' })
];
function world(imports) {
  const stamps = { _bootstrap: { admins: [ANNA] } };
  events.forEach(e => { stamps[e.id] = stampOf(e, e.at); });
  const files = imports.map(i => ({ ...i, _file: i.id + '.json' }));
  files.forEach(i => { stamps['import-' + i.id] = stampOf(i, i.importedAt); });
  const c = replay(events, bundled, stamps, 'stamp', files);
  return { c, view: deriveAccess(c, c.imports, NOW) };
}
const dir = (id, importedAt, records, sourceId = 'hr') => ({ id, sourceId, kind: 'directory', importedAt, records });

test('directory: gpnKey', () => {
  for (const v of ['00123456', '123456', '123456.0', ' 123456 ', 123456]) assert.equal(gpnKey(v), '123456', String(v));
  for (const v of ['PACLI_x', 'svc-onboard', '', null, undefined, '12 34', '1e5']) assert.equal(gpnKey(v), '', String(v));
});

test('directory: later import wins per GPN', () => {
  const { view } = world([
    dir('d1', '2026-11-01T09:00:00.000Z', [{ gpn: '00123456', name: 'Old Name', email: 'old@example.com' }, { gpn: '777', name: 'Only Old', email: 'only.old@example.com' }]),
    dir('d2', '2026-12-01T09:00:00.000Z', [{ gpn: '123456', name: 'Nia Roth', email: ' Nia.Roth@example.com ', lineManagerGpn: '00999', lineManagerName: 'Max Boss', rank: 'Director', division: 'Group Functions' }]),
    dir('d3', '2026-12-05T09:00:00.000Z', [{ gpn: '0123456', name: 'Nia Roth (HR 2)', email: 'nia.roth2@example.com' }, { gpn: '55', name: 'Second Source', email: 'second@example.com' }], 'hr2')
  ]);
  assert.deepEqual(view.people.map(p => p.gpnKey).sort(), ['123456', '123456', '55']); // latest import of each source
  const m = directoryOf(view);
  assert.equal(m.size, 2);
  assert.equal(m.get('123456').name, 'Nia Roth (HR 2)'); // the later importedAt wins across sources
  assert.equal(m.get('123456').email, 'nia.roth2@example.com');
  assert.equal(directoryOf(view), m); // memoised per view
  const only = world([dir('d2', '2026-12-01T09:00:00.000Z', [{ gpn: '123456', name: 'Nia Roth', email: ' Nia.Roth@example.com ', lineManagerGpn: '00999', lineManagerName: 'Max Boss', rank: 'Director', division: 'Group Functions' }])]);
  const p = directoryOf(only.view).get('123456');
  assert.deepEqual({ ...p }, { gpn: '123456', gpnKey: '123456', name: 'Nia Roth', email: 'nia.roth@example.com', lineManagerGpn: '00999', lineManagerName: 'Max Boss', rank: 'Director', division: 'Group Functions', sourceId: 'hr', importedAt: '2026-12-01T09:00:00.000Z' });
});

test('directory: rows without e-mail or GPN are dropped', () => {
  const { view } = world([dir('d1', '2026-12-01T09:00:00.000Z', [
    { gpn: '1', name: 'A', email: '' }, { gpn: '2', name: 'B', email: 'nobody' }, { gpn: 'svc-x', name: 'C', email: 'c@example.com' },
    { gpn: '', name: 'D', email: 'd@example.com' }, { gpn: '4', name: 'E', email: 'e@example.com' }
  ])]);
  assert.deepEqual(view.people.map(p => p.name), ['E']);
});

test('directory: not an item', () => {
  const { view } = world([dir('d1', '2026-12-01T09:00:00.000Z', [{ gpn: '4', name: 'E', email: 'e@example.com' }])]);
  assert.equal([...view.byKey.keys()].filter(k => k.startsWith('dir:')).length, 0);
  assert.equal(view.byKey.size, 0);
  assert.deepEqual([view.rotations.length, view.requests.length, view.access.length], [0, 0, 0]);
});

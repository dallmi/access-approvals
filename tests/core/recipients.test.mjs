// Source kind `recipient` (reminder recipient lists): rows of the latest import, no item semantics.
// Stamp mode: Anna is the bootstrap admin, holds `importer` and signs the configuration and the imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { normEmail, roleOf } from '../../core/util.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-12-14T07:00:00.000Z');
const MAIL = { anna: 'anna.keller@example.com' };
const NAME = { anna: 'Anna Keller' };
const T0 = '2026-01-01T07:00:00.000Z';
const ev = (id, time, type, payload, who = 'anna') => ({ id, at: time, type, by: NAME[who], payload, _file: id + '.json', _who: who });
const base = () => [
  ev('r1', T0, 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  ev('pe1', '2026-01-01T07:30:00.000Z', 'person_upsert', { id: 'p-anna', name: NAME.anna, email: MAIL.anna, roles: ['r-lead', 'importer'] }),
  ev('s1', '2026-01-01T08:00:00.000Z', 'source_upsert', { id: 'vault', name: 'Vault', kind: 'rotation' }),
  ev('s2', '2026-01-01T08:01:00.000Z', 'source_upsert', { id: 'list', name: 'Recipients', kind: 'recipient' })
];
const stampOf = (x, email, created) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created });

// imports: [{ id, sourceId, kind, importedAt, records }]
function world(imports) {
  const all = base();
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  all.forEach(e => { stamps[e.id] = stampOf(e, MAIL.anna, e.at); });
  const files = imports.map(i => ({ ...i, _file: i.id + '.json' }));
  files.forEach(i => { stamps['import-' + i.id] = stampOf(i, MAIL.anna, i.importedAt); });
  const c = replay(all.map(({ _who, ...e }) => e), bundled, stamps, 'stamp', files);
  return { c, view: deriveAccess(c, c.imports, NOW) };
}
const list = (id, importedAt, records) => ({ id, sourceId: 'list', kind: 'recipient', importedAt, records });
const vault = records => ({ id: 'v1', sourceId: 'vault', kind: 'rotation', importedAt: '2026-12-13T09:00:00.000Z', records });

test('recipients: rows of the latest import only', () => {
  const { view } = world([
    list('l1', '2026-12-01T09:00:00.000Z', [{ account: 'old', email: 'old@example.com' }]),
    list('l2', '2026-12-10T09:00:00.000Z', [{ account: 'new', email: ' new@example.com ', person: 'Nia Roth', role: 'To' }])
  ]);
  assert.equal(view.recipients.length, 1);
  const r = view.recipients[0];
  assert.equal(r.account, 'new');
  assert.equal(r.email, 'new@example.com');
  assert.equal(r.person, 'Nia Roth');
  assert.equal(r.sourceId, 'list');
  assert.equal(r.accountKey, 'new|');
  assert.ok(r.key.startsWith('rcp:list:'));
});

test('recipients: rows without a valid e-mail are dropped', () => {
  const { view } = world([list('l1', '2026-12-10T09:00:00.000Z', [
    { account: 'a', email: 'nobody' }, { account: 'b' }, { account: 'c', email: 'x@y' }, { account: 'd', email: ' d@example.com ' }
  ])]);
  assert.deepEqual(view.recipients.map(r => r.account), ['d']);
  assert.equal(view.recipients[0].email, 'd@example.com');
});

test('recipients: role normalised', () => {
  const rows = ['cc', 'Copy', 'Kopie', '', 'to', 'x'].map((role, i) => ({ account: 'a' + i, email: `p${i}@example.com`, role }));
  const { view } = world([list('l1', '2026-12-10T09:00:00.000Z', rows)]);
  assert.deepEqual(view.recipients.map(r => r.role), ['CC', 'CC', 'CC', 'To', 'To', 'To']);
  assert.equal(roleOf(' CC '), 'CC');
  assert.equal(roleOf(undefined), 'To');
  assert.equal(normEmail('  Max@example.com '), 'max@example.com');
});

test('recipients: not an item', () => {
  const rot = [{ account: 'svc-a', platform: 'Windows', safe: 'S1', nextDue: '2026-12-20' }];
  const without = world([vault(rot)]).view;
  const { view } = world([vault(rot), list('l1', '2026-12-10T09:00:00.000Z', [{ account: 'svc-a', platform: 'Windows', safe: 'S1', email: 'a@example.com' }])]);
  assert.equal(view.recipients.length, 1);
  assert.equal(view.recipients[0].accountKey, 'svc-a|windows');
  assert.ok(![...view.byKey.keys()].some(k => k.startsWith('rcp:')));
  assert.equal(view.rotations.length, without.rotations.length);
  assert.equal(view.access.length, without.access.length);
  assert.equal(view.requests.length, without.requests.length);
  assert.equal(view.byKey.size, without.byKey.size);
});

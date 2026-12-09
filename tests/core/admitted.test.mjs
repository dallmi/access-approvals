// The display shows only admitted imports (final review I1). Outside demo mode State.imports holds only imports
// that are trusted and signed by an Importer; every other import (pending, bad-id, conflict, tampered, bad-stamp,
// not-importer) is in State.otherImports, for the import history only. So the lists, the digest, the MCP views and
// the metrics never show an import that does not count. TZ=UTC comes from the npm script "test:core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { buildDigest } from '../../core/digest.js';
import { metrics } from '../../core/metrics.js';

const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];
const NOW = new Date('2026-03-10T12:00:00.000Z');
const MAIL = { anna: 'anna.keller@example.com', marc: 'marc.weber@example.com', lea: 'lea.brunner@example.com', paul: 'paul.huber@example.com' };
const NAME = { anna: 'Anna Keller', marc: 'Marc Weber', lea: 'Lea Brunner', paul: 'Paul Huber' };
const T = (h, m = 0) => `2026-03-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const ev = (id, at, type, payload) => ({ id, at, type, by: 'Anna Keller', payload, _file: id + '.json' });
const person = (id, roles, at) => ev('pe' + id, at, 'person_upsert', { id: 'p-' + id, name: NAME[id], email: MAIL[id], roles });
const events = [
  ev('r1', T(7), 'role_upsert', { id: 'r-lead', name: 'Lead', requestTypes: ['*'], platforms: ['*'] }),
  person('anna', ['r-lead'], T(7, 30)), person('marc', ['r-lead', 'importer'], T(7, 31)),
  person('lea', [], T(7, 32)), person('paul', ['r-lead'], T(7, 33)),
  ev('s1', T(8), 'source_upsert', { id: 'portal', name: 'Portal', kind: 'request' })
];
const rec = (requestId, requestedAt, o = {}) => ({ requestId, account: '@ceo', platform: 'X', requestType: 'New access', requestedFor: 'Nina Graf', requestedBy: 'Nina Graf', requestedAt, status: 'pending', ...o });
const imp = (id, at, records, file = id + '.json') => ({ id, sourceId: 'portal', sourceName: 'Portal', kind: 'request', importedAt: at, records, _file: file });
const stampOf = (x, email, created, o = {}) => ({ eventId: x.id, fileName: x._file, createdBy: email, modifiedBy: email, created, modified: created, versionLabel: '1.0', stampedAt: created, ...o });

// Marc (Importer) brought in REQ-1; every newer import below would add REQ-2 (8 days old) and change REQ-1
const trustedImport = imp('i1', T(9), [rec('REQ-1', '2026-03-08')]);
const newer = (id, file) => imp(id, T(10), [rec('REQ-1', '2026-02-01', { platform: 'Y' }), rec('REQ-2', '2026-03-02')], file);

function world(extra = [], extraStamps = {}, mode = 'stamp') {
  const imports = [trustedImport, ...extra];
  const stamps = { _bootstrap: { admins: [MAIL.anna] } };
  events.forEach(e => { stamps[e.id] = stampOf(e, MAIL.anna, e.at); });
  stamps['import-i1'] = stampOf(trustedImport, MAIL.marc, trustedImport.importedAt);
  Object.assign(stamps, extraStamps);
  const evs = mode === 'author' ? events.map(e => ({ ...e, account: MAIL.anna })) : events;
  const c = replay(evs, bundled, mode === 'stamp' ? stamps : {}, mode, mode === 'author' ? imports.map(i => ({ ...i, account: i.account === undefined ? MAIL.marc : i.account })) : imports);
  const view = deriveAccess(c, c.imports, NOW);
  return { c, view, digest: buildDigest(c, view, NOW, 'Anna Keller'), m: metrics(c, view, NOW) };
}
// what the display shows, without the parts that name the import
const shown = w => ({
  requests: w.view.requests.map(r => ({ key: r.key, platform: r.platform, requestedAt: r.requestedAt, age: r.age })),
  pending: w.digest.pendingRequests,
  openByAge: w.m.openByAge
});

const baseline = world();

test('I1 baseline: only the trusted Importer import is shown', () => {
  assert.deepEqual(baseline.c.imports.map(i => i.id), ['i1']);
  assert.deepEqual(baseline.c.otherImports, []);
  assert.deepEqual(shown(baseline).requests.map(r => r.key), ['req:portal:REQ-1']);
  assert.equal(shown(baseline).pending.length, 1);
});

const cases = {
  'a bad-id import': () => world([newer('BAD-2')], { 'import-BAD-2': stampOf(newer('BAD-2'), MAIL.marc, T(10)) }),
  'a pending (unstamped) import': () => world([newer('i2')]),
  'a conflict import (two files, no stamp names one)': () => world([newer('i2'), newer('i2', 'i2-copy.json')]),
  'a tampered import': () => world([newer('i2')], { 'import-i2': stampOf(newer('i2'), MAIL.marc, T(10), { modifiedBy: MAIL.lea }) }),
  'an import by a non-Importer': () => world([newer('i2')], { 'import-i2': stampOf(newer('i2'), MAIL.lea, T(10)) })
};
const status = { 'a bad-id import': 'bad-id', 'a pending (unstamped) import': 'pending', 'a conflict import (two files, no stamp names one)': 'conflict', 'a tampered import': 'tampered', 'an import by a non-Importer': 'invalid' };

for (const [name, make] of Object.entries(cases)) {
  test(`I1: ${name}, newer than a trusted Importer import, leaves the lists, the digest and the metrics unchanged`, () => {
    const w = make();
    const id = w.c.otherImports[0] && w.c.otherImports[0].id;
    assert.equal(w.c.importTrust[id].status, status[name]);
    assert.deepEqual(w.c.imports.map(i => i.id), ['i1']);
    assert.ok(w.c.otherImports.length >= 1 && w.c.otherImports.every(i => i.id === id), JSON.stringify(w.c.otherImports.map(i => i.id)));
    assert.deepEqual(shown(w), shown(baseline));
  });
}

test('I1: author mode shows only admitted imports; a pending one is history only', () => {
  const a = world([{ ...newer('i2'), account: '' }], {}, 'author');
  assert.equal(a.c.importTrust.i2.status, 'pending');
  assert.deepEqual(a.c.imports.map(i => i.id), ['i1']);
  assert.deepEqual(a.c.otherImports.map(i => i.id), ['i2']);
  assert.deepEqual(shown(a), shown(world([], {}, 'author')));
});

test('I1: demo mode is unchanged (every import is shown)', () => {
  const d = world([newer('i2')], {}, 'demo');
  assert.deepEqual(d.c.imports.map(i => i.id), ['i1', 'i2']);
  assert.deepEqual(d.c.otherImports, []);
  assert.deepEqual(d.view.requests.map(r => r.key).sort(), ['req:portal:REQ-1', 'req:portal:REQ-2']);
});

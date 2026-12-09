import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess, approverRoles } from '../../core/access.js';
import { defineWorkflow, grantMatches, migrateRole } from '../../core/workflows.js';

const require = createRequire(import.meta.url);
const { reduceView } = require('../golden/reduce.js');
const g = JSON.parse(readFileSync(new URL('../golden/demo.json', import.meta.url), 'utf8'));
const dir = new URL('../../workflows/', import.meta.url);
const bundled = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
const aa = () => JSON.parse(JSON.stringify(bundled.find(w => w.id === 'access-approvals')));
const now = new Date(g.now);

test('defineWorkflow accepts the bundled access-approvals definition', () => {
  assert.deepEqual(defineWorkflow(aa()), { ok: true, errors: [] });
});

test('defineWorkflow rejects each error case', () => {
  const bad = patch => defineWorkflow({ ...aa(), ...patch });
  for (const k of ['id', 'name', 'origin']) { const d = aa(); delete d[k]; const r = defineWorkflow(d); assert.equal(r.ok, false, k); assert.ok(r.errors.length, k); }
  assert.equal(bad({ stages: [] }).ok, false);
  assert.equal(bad({ stages: [{ id: 'a', name: 'A', required: 0 }] }).ok, false);
  assert.equal(bad({ stages: [{ id: 'a', name: 'A', required: 1 }, { id: 'a', name: 'B', required: 1 }] }).ok, false);
  assert.equal(bad({ origin: 'weird' }).ok, false);
});

test('migrated roles give the golden approver roles per request', () => {
  const state = replay(g.events, bundled, {}, 'demo', g.imports);
  const view = deriveAccess(state, g.imports, now);
  const got = Object.fromEntries(view.requests.map(r => [r.key, r.roles.map(x => x.id)]));
  const want = Object.fromEntries(g.view.requests.map(r => [r.key, r.roles]));
  assert.deepEqual(got, want);
  assert.ok(Object.keys(got).length > 0);
  const lead = state.roles['r-lead'];
  assert.deepEqual(lead.grants, [{ workflow: 'access-approvals', stage: 'decide', missing: 'match', match: { requestType: '*', platform: '*' } }]);
  assert.ok(approverRoles(state, 'access-approvals', 'decide', { requestType: 'Rotation', platform: 'X' }).length > 0);
  assert.equal(approverRoles(state, 'other', 'decide', { requestType: 'Rotation' }).length, 0);
});

test('grantMatches: workflow, stage and field matches', () => {
  const gr = { workflow: 'w', stage: 's', match: { a: ['X', 'y'], b: '*' } };
  assert.equal(grantMatches(gr, 'w', 's', { a: 'x', b: 'q' }), true);
  assert.equal(grantMatches(gr, 'w', 't', { a: 'x' }), false);
  assert.equal(grantMatches(gr, 'v', 's', { a: 'x' }), false);
  assert.equal(grantMatches(gr, 'w', 's', { a: 'z' }), false);
  assert.equal(grantMatches({ workflow: 'w', match: {} }, 'w', 'any', {}), true);
});

const ev = (id, at, type, payload) => ({ id, at, type, by: 'x', payload });

test('settings_set requiredApprovals/approvalMode override the definition', () => {
  const s = replay([ev('e1', '2026-01-01T00:00:00Z', 'settings_set', { key: 'requiredApprovals', value: 2 }), ev('e2', '2026-01-02T00:00:00Z', 'settings_set', { key: 'approvalMode', value: 'flow' })], bundled, {}, 'demo');
  const w = s.workflows['access-approvals'];
  assert.equal(w.current.stages[0].required, 2);
  assert.equal(w.current.approvalMode, 'flow');
  assert.equal(w.versions[0].version, 1);
  assert.equal(w.current.stages[0].id, 'decide');
  assert.equal(w.versions[w.versions.length - 1].version, w.versions.length);
  assert.equal(bundled.find(x => x.id === 'access-approvals').stages[0].required, 1);
});

test('workflow_upsert adds a version; invalid ones land in invalid', () => {
  const def = { ...aa(), name: 'Access Approvals v2' };
  const bad = { ...aa(), stages: [] };
  const s = replay([ev('w1', '2026-02-01T00:00:00Z', 'workflow_upsert', def), ev('w2', '2026-02-02T00:00:00Z', 'workflow_upsert', bad)], bundled, {}, 'demo');
  assert.equal(s.workflows['access-approvals'].current.name, 'Access Approvals v2');
  assert.equal(s.workflows['access-approvals'].versions.length, 2);
  assert.equal(s.invalid.length, 1);
  assert.equal(s.invalid[0].eventId, 'w2');
});

test('a workflow_upsert after an import leaves that import on the old defVersion', () => {
  const state = replay([...g.events, ev('wz', '2099-01-01T00:00:00Z', 'workflow_upsert', { ...aa(), name: 'later' })], bundled, {}, 'demo', g.imports);
  const view = deriveAccess(state, g.imports, now);
  assert.equal(state.workflows['access-approvals'].current.name, 'later');
  const items = [...view.rotations, ...view.requests, ...view.access];
  assert.ok(items.length > 0);
  assert.ok(items.every(i => i.defVersion === 1));
  const early = replay([...g.events, ev('wy', '2000-01-01T00:00:00Z', 'workflow_upsert', { ...aa(), name: 'earlier' })], bundled, {}, 'demo', g.imports);
  assert.ok(deriveAccess(early, g.imports, now).requests.every(i => i.defVersion === 2));
});

test('required approvals reach the derived local state', () => {
  const s = replay([...g.events, ev('rq', '2000-01-01T00:00:00Z', 'settings_set', { key: 'requiredApprovals', value: 2 })], bundled, {}, 'demo', g.imports);
  assert.ok(deriveAccess(s, g.imports, now).requests.every(r => r.local.need === 2));
});

test('a requiredApprovals change after an import does not touch that import (pinning)', () => {
  const base = replay(g.events, bundled, {}, 'demo', g.imports), before = deriveAccess(base, g.imports, now);
  const maxAt = g.imports.reduce((m, i) => (i.importedAt > m ? i.importedAt : m), '');
  const later = replay([...g.events, ev('rl', '2099-01-01T00:00:00Z', 'settings_set', { key: 'requiredApprovals', value: 2 })], bundled, {}, 'demo', g.imports);
  assert.ok(maxAt < '2099');
  const after = deriveAccess(later, g.imports, now);
  assert.equal(later.workflows['access-approvals'].current.stages[0].required, 2);
  assert.ok(after.requests.length > 0);
  after.requests.forEach((r, i) => { assert.equal(r.defVersion, 1); assert.equal(r.local.need, 1); assert.deepEqual(r.local, before.requests[i].local); });
});

test('missing field: migrated grants match, native grants do not', () => {
  const mig = migrateRole({ id: 'r', requestTypes: ['Rotation'], platforms: ['X'] }).grants[0];
  assert.equal(grantMatches(mig, 'access-approvals', 'decide', { requestType: 'Rotation' }), true);
  assert.equal(grantMatches(mig, 'access-approvals', 'decide', { requestType: 'Rotation', platform: 'LinkedIn' }), false);
  const nat = { workflow: 'press-release', match: { division: ['Investment Bank'] } };
  assert.equal(grantMatches(nat, 'press-release', 'legal', {}), false);
  assert.equal(grantMatches(nat, 'press-release', 'legal', { division: 'Investment Bank' }), true);
});

test('defineWorkflow: approvalMode is optional, else tool or flow', () => {
  assert.equal(defineWorkflow({ ...bundled[0], approvalMode: 'flow' }).ok, true);
  const { approvalMode, ...without } = bundled[0];
  assert.equal(defineWorkflow(without).ok, true);
  assert.deepEqual(defineWorkflow({ ...bundled[0], approvalMode: 'email' }).errors, ['unknown approval mode: email']);
});

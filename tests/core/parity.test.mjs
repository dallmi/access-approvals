// TZ=UTC comes from the npm script "test:core" (ES imports are hoisted, so setting it here would run too late)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';
import { buildDigest } from '../../core/digest.js';

const require = createRequire(import.meta.url);
const { reduceView, reduceDigest } = require('../golden/reduce.js');
const g = JSON.parse(readFileSync(new URL('../golden/demo.json', import.meta.url), 'utf8'));
const now = new Date(g.now);

test('runs in UTC like the golden capture', () => {
  assert.equal(new Date().getTimezoneOffset(), 0);
});

test('replay carries an invalid list', () => {
  assert.deepEqual(replay(g.events, [], {}, 'demo', g.imports).invalid, []);
});

test('deriveAccess matches the golden view', () => {
  const state = replay(g.events, [], {}, 'demo', g.imports);
  // the golden went through JSON (as -0 -> 0), so compare the JSON form
  const got = JSON.parse(JSON.stringify(reduceView(deriveAccess(state, g.imports, now))));
  assert.deepEqual(got, g.view);
});

test('buildDigest matches the golden digest (without generatedAt)', () => {
  const state = replay(g.events, [], {}, 'demo', g.imports);
  const view = deriveAccess(state, g.imports, now);
  const { generatedAt, ...got } = reduceDigest(buildDigest(state, view, now, 'Lea Brunner'));
  const { generatedAt: _g, ...want } = g.digest;
  assert.equal(generatedAt, g.now);
  assert.deepEqual(got, want);
});

test('local.counted is the counted approvals of the state (tool and flow), which the pill shows', async () => {
  const { stageTally } = await import('../../core/workflows.js');
  const state = replay(g.events, [], {}, 'demo', g.imports);
  const view = deriveAccess(state, g.imports, now);
  view.requests.forEach(r => assert.equal(r.local.counted, stageTally(state, 'access-approvals', 'decide', r.key, r.defVersion).approvals, r.key));
  // the demo's Power Automate approval counts although no tool decision was recorded
  assert.ok(view.requests.some(r => r.local.counted > r.local.approvals));
});

// I4: the app replays with the bundled definitions (BUNDLED_WORKFLOWS), not with []: the golden must hold there too
const bundled = [JSON.parse(readFileSync(new URL('../../workflows/access-approvals.json', import.meta.url), 'utf8'))];

test('with the bundled definitions: no invalid entries and the golden view', () => {
  const state = replay(g.events, bundled, {}, 'demo', g.imports);
  assert.deepEqual(state.invalid, []);
  assert.deepEqual(JSON.parse(JSON.stringify(reduceView(deriveAccess(state, g.imports, now)))), g.view);
});

test('with the bundled definitions: the display list State.imports is the imports as given (demo)', () => {
  const state = replay(g.events, bundled, {}, 'demo', g.imports);
  assert.deepEqual(state.imports, g.imports);
  assert.deepEqual(JSON.parse(JSON.stringify(reduceView(deriveAccess(state, state.imports, now)))), g.view);
});

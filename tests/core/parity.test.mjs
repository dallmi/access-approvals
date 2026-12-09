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

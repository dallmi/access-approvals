import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NodeFolderStore } from '../folder-store.mjs';
import { newId } from '../ids.mjs';
import { stampFolder } from '../demo/stamper.mjs';
import { makeDemoFolder } from '../demo/make-demo-folder.mjs';
import { replay } from '../../core/replay.js';

const read = async rel => JSON.parse(await fs.readFile(new URL(rel, import.meta.url), 'utf8'));
const bundled = [await read('../../workflows/access-approvals.json')];
const golden = await read('../../tests/golden/demo.json');
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'aa-demo-'));
const demo = async () => { const root = path.join(await tmp(), 'ws'); await makeDemoFolder(root); return root; };
const replayDemo = async root => { const { events, imports, stamps } = await new NodeFolderStore(root).readAll(); return replay(events, bundled, stamps, 'stamp', imports); };
const counts = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.length : Object.keys(v).length]));

test('refuses a real folder', async () => {
  const root = await tmp();
  await fs.writeFile(path.join(root, 'workspace.json'), JSON.stringify({ app: 'access-approvals', version: 1 }));
  await assert.rejects(stampFolder(root), /not a demo folder/);
  await assert.rejects(fs.stat(path.join(root, 'stamps')));
});

test('demo folder replays clean in stamp mode', async () => {
  const root = await demo(), cfg = await replayDemo(root), { events } = await new NodeFolderStore(root).readAll();
  assert.deepEqual(cfg.invalid, []);
  // validity covers the events that configure or decide, so it is shorter than the event list
  for (const [id, v] of Object.entries(cfg.validity)) assert.equal(v.status, 'valid', id);
  const flow = events.find(e => e.type === 'settings_set' && e.payload.key === 'flowAccounts');
  assert.equal(cfg.validity[flow.id].status, 'valid');
  assert.deepEqual(cfg.settings.flowAccounts, ['flow@example.com']);
});

test('same decisions as the browser demo', async () => {
  const stamped = await replayDemo(await demo());
  const browser = replay(golden.events, bundled, {}, 'demo', golden.imports);
  for (const k of ['decisions', 'notes', 'flow']) assert.deepEqual(counts(stamped[k]), counts(browser[k]), k);
});

test('agent events are signed by the principal', async () => {
  const root = await demo(), s = new NodeFolderStore(root), id = newId();
  await s.writeEvent({ id, at: '2026-12-09T09:30:00.000Z', by: 'Drafting agent', type: 'note_added', payload: {}, actor: { kind: 'agent', name: 'Drafting agent', for: 'p-lea' } });
  assert.equal(await stampFolder(root), 1);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'stamps', id + '.json'), 'utf8')).createdBy, 'lea.brunner@example.com');
});

test('idempotent', async () => {
  const root = await demo();
  assert.equal(await stampFolder(root), 0);
});

test('an id from inside a file never leaves stamps/', async () => {
  const root = await demo(), before = (await fs.readdir(path.join(root, 'stamps'))).length;
  const name = '2026-12-09T10-00-00-000Z_lea-brunner_abcd1234.json';
  await fs.writeFile(path.join(root, 'events', name), JSON.stringify({ id: '../../escaped', type: 'note_added', at: '2026-12-09T10:00:00.000Z', by: 'Lea Brunner', payload: {} }));
  assert.equal(await stampFolder(root), 0);
  assert.equal((await fs.readdir(path.join(root, 'stamps'))).length, before);
  await assert.rejects(fs.stat(path.join(root, '..', 'escaped.json')));
  await assert.rejects(fs.stat(path.join(root, 'escaped.json')));
});

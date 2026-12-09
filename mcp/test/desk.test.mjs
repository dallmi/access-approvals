import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openDesk } from '../desk.mjs';
import { VIEWS } from '../views.mjs';
import { NodeFolderStore } from '../folder-store.mjs';
import { newId } from '../ids.mjs';
import { stampFolder } from '../demo/stamper.mjs';
import { makeDemoFolder } from '../demo/make-demo-folder.mjs';
import { replay } from '../../core/replay.js';
import { deriveAccess } from '../../core/access.js';

const NOW = '2026-12-09T09:00:00.000Z';
const read = async rel => JSON.parse(await fs.readFile(new URL(rel, import.meta.url), 'utf8'));
const golden = await read('../../tests/golden/demo.json');
const bundled = [await read('../../workflows/access-approvals.json')];
const demo = async () => { const root = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'aa-desk-')), 'ws'); await makeDemoFolder(root); return root; };
const open = (root, o = {}) => openDesk({ root, agentName: 'Drafting agent', actFor: 'p-lea', clock: () => NOW, ...o });
const eventFiles = async root => (await fs.readdir(path.join(root, 'events'))).length;
const firstRequest = async desk => (desk.listItems(await desk.load(), { kind: 'request' }).items[0]).key;

test('lists the demo requests', async () => {
  const desk = open(await demo()), s = await desk.load();
  const cfg = replay(golden.events, bundled, {}, 'demo', golden.imports);
  const expected = deriveAccess(cfg, cfg.imports, new Date(NOW)).requests.length;
  assert.ok(expected > 0);
  assert.equal(desk.listItems(s, { kind: 'request' }).total, expected);
});

test('comment is written as the agent', async () => {
  const root = await demo(), desk = open(root), itemKey = await firstRequest(desk), before = await eventFiles(root);
  const r = await desk.run({ type: 'comment', itemKey, text: 'Checked the account owner.' });
  assert.equal(r.written.length, 1);
  assert.equal(await eventFiles(root), before + 1);
  const e = JSON.parse(await fs.readFile(path.join(root, 'events', r.written[0]), 'utf8'));
  assert.equal(e.type, 'note_added');
  assert.equal(e.by, 'Drafting agent (for Lea Brunner)');
  assert.deepEqual(e.actor, { kind: 'agent', name: 'Drafting agent', for: 'p-lea' });
  await stampFolder(root);
  const item = desk.getItem(await desk.load(), itemKey);
  assert.ok(item.notes.some(n => n.text === 'Checked the account owner.' && n.by === e.by));
});

test('decide is refused, for a request the principal could decide herself', async () => {
  const root = await demo(), desk = open(root), itemKey = desk.myQueue(await desk.load())[0].key, before = await eventFiles(root);
  assert.deepEqual(await desk.run({ type: 'decide', itemKey, decision: 'approved' }), { error: 'agents may not decide or configure' });
  assert.equal(await eventFiles(root), before);
});

test('sees files written by another writer', async () => {
  const root = await demo(), desk = open(root), itemKey = await firstRequest(desk);
  await new NodeFolderStore(root).writeEvent({ id: newId(), type: 'note_added', at: NOW, by: 'Marc Weber', payload: { itemKey, text: 'From the browser.' } });
  await stampFolder(root);
  assert.ok(desk.getItem(await desk.load(), itemKey).notes.some(n => n.text === 'From the browser.'));
});

test('unknown principal', async () => {
  const root = await demo(), itemKey = await firstRequest(open(root));
  assert.deepEqual(await open(root, { actFor: 'p-nobody' }).run({ type: 'comment', itemKey, text: 'x' }), { error: 'agent acts for an unknown person' });
});

test('limit', async () => {
  const desk = open(await demo()), s = await desk.load(), all = desk.listItems(s, {});
  const two = desk.listItems(s, { limit: 2 });
  assert.equal(two.items.length, 2);
  assert.equal(two.total, all.total);
});

test('filters, workflows, queue and unknown items', async () => {
  const desk = open(await demo()), s = await desk.load();
  const reqs = desk.listItems(s, { kind: 'request' }).items;
  assert.ok(reqs.every(i => i.workflow === 'access-approvals' && i.kind === 'request'));
  const pending = desk.listItems(s, { state: 'none' });
  assert.ok(pending.items.every(i => i.state === 'none'));
  const total = desk.listItems(s, {}).total, late = desk.listItems(s, { overdue: true }).total;
  assert.equal(late, 11);
  assert.equal(late + desk.listItems(s, { overdue: false }).total, total);
  const wf = desk.listWorkflows(s.cfg).find(w => w.id === 'access-approvals');
  assert.ok(wf.viewable && wf.stages.length && wf.version >= 1);
  assert.deepEqual(desk.myQueue(s).map(i => i.key).sort(), ['req:portal:REQ-4107', 'req:portal:REQ-4110']);
  assert.deepEqual(desk.getItem(s, 'nope'), { error: 'unknown item' });
  const d = desk.getItem(s, reqs[0].key);
  assert.ok(Array.isArray(d.couldDecide) && typeof d.flow.requested === 'boolean');
});

test('a second workflow plugs in by registration', async () => {
  const fakeView = {
    items: () => [{ key: 'tf:1', workflowId: 'test-flow' }],
    summary: it => ({ key: it.key, workflow: 'test-flow', kind: 'ticket', state: 'open', assignedTo: null, ageDays: 1 }),
    detail: it => ({ key: it.key, workflow: 'test-flow', kind: 'ticket', state: 'open', assignedTo: null, ageDays: 1, custom: true }),
    canDecide: () => false
  };
  const desk = open(await demo(), { views: { ...VIEWS, 'test-flow': fakeView } }), s = await desk.load();
  assert.deepEqual(desk.listItems(s, { workflow: 'test-flow' }).items.map(i => i.key), ['tf:1']);
  assert.equal(desk.getItem(s, 'tf:1').custom, true);
});

test('an item whose workflow has no view is left out', async () => {
  const stray = { items: () => [{ key: 'x:1' }], summary: () => ({ key: 'x:1', workflow: 'no-view', kind: 'k', state: null, assignedTo: null, ageDays: null }), detail: () => ({}), canDecide: () => false };
  const desk = open(await demo(), { views: { stray } }), s = await desk.load();
  assert.equal(desk.listItems(s, {}).total, 0);
  assert.deepEqual(desk.getItem(s, 'x:1'), { error: 'unknown item' });
});

test('a view registered twice does not list an item twice', async () => {
  const root = await demo(), base = await open(root).load();
  const total = open(root).listItems(base, { limit: 200 }).total;
  assert.equal(total, 103);
  const desk = open(root, { views: { ...VIEWS, 'other-mirror': VIEWS['access-approvals'] } }), s = await desk.load();
  const all = desk.listItems(s, { limit: 200 });
  assert.equal(all.total, 103);
  assert.equal(new Set(all.items.map(i => i.key)).size, all.items.length);
  assert.equal(desk.myQueue(s).length, 2);
});

test('the person the agent acts for has no e-mail address', async () => {
  const root = await demo(), itemKey = await firstRequest(open(root));
  await new NodeFolderStore(root).writeEvent({ id: newId(), type: 'person_upsert', at: '2026-12-09T08:00:00.000Z', by: 'Sara Rossi', payload: { id: 'p-noemail', name: 'No Mail', roles: [] } });
  await stampFolder(root);
  const before = await eventFiles(root);
  assert.deepEqual(await open(root, { actFor: 'p-noemail' }).run({ type: 'comment', itemKey, text: 'x' }), { error: 'the person the agent acts for has no e-mail address' });
  assert.equal(await eventFiles(root), before);
});

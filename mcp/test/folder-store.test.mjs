import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NodeFolderStore, NAME_RE } from '../folder-store.mjs';
import { newId } from '../ids.mjs';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'aa-mcp-'));
const put = async (root, rel, text) => { const p = path.join(root, rel); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, text); };
const ev = { id: 'ab12cd34', at: '2026-12-09T10:00:00.000Z', by: 'Lea Brunner', type: 'note_added', payload: {} };

test('writes events with browser naming', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  const name = await s.writeEvent({ ...ev });
  assert.match(name, NAME_RE);
  assert.ok(name.endsWith('_lea-brunner_ab12cd34.json'));
  assert.deepEqual(await fs.readdir(path.join(root, 'events')), [name]);
  const j = JSON.parse(await fs.readFile(path.join(root, 'events', name), 'utf8'));
  assert.equal(j._file, undefined);
  assert.equal(j.id, 'ab12cd34');
});

test('reads back with _file', async () => {
  const s = new NodeFolderStore(await tmp());
  const name = await s.writeEvent({ ...ev });
  const { events } = await s.readAll();
  assert.equal(events.length, 1);
  assert.equal(events[0]._file, name);
});

test('imports go under their source', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  const name = await s.writeImport({ id: 'im1', sourceId: 'portal', importedBy: 'Sara Rossi', importedAt: '2026-12-09T10:00:00.000Z', records: [] });
  assert.match(name, NAME_RE);
  assert.ok(name.endsWith('_sara-rossi_im1.json'));
  assert.deepEqual(await fs.readdir(path.join(root, 'imports', 'portal')), [name]);
  const { imports } = await s.readAll();
  assert.equal(imports[0]._file, name);
  assert.equal(imports[0].id, 'im1');
});

test('stamps keyed like the browser', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  await put(root, 'stamps/ab12cd34.json', JSON.stringify({ eventId: 'ab12cd34', by: 'x' }));
  await put(root, 'stamps/import-im1.json', JSON.stringify({ eventId: 'im1' }));
  await put(root, 'stamps/_bootstrap.json', JSON.stringify({ admins: ['a@example.com'] }));
  await put(root, 'stamps/zz.json', JSON.stringify({ eventId: 'other' }));
  const { stamps } = await s.readAll();
  assert.deepEqual(Object.keys(stamps).sort(), ['_bootstrap', 'ab12cd34', 'import-im1']);
  assert.deepEqual(stamps._bootstrap, { admins: ['a@example.com'] });
  assert.equal(s.info().unexpected, 1);
});

test('skips unreadable and foreign files', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  await put(root, 'events/notes.txt', 'hello');
  await put(root, 'events/2026-12-09T10-00-00-000Z_lea-brunner_ab12cd34.json', '{"id":');
  const { events } = await s.readAll();
  assert.deepEqual(events, []);
  assert.equal(s.info().unexpected, 1);
});

test('missing folders read as empty', async () => {
  const s = new NodeFolderStore(await tmp());
  assert.deepEqual(await s.readAll(), { events: [], imports: [], stamps: {} });
  assert.deepEqual(s.info(), { kind: 'folder', shared: true, identity: 'stamp', unexpected: 0 });
});

test('reads fresh on every call', async () => {
  const s = new NodeFolderStore(await tmp());
  await s.writeEvent({ ...ev });
  assert.equal((await s.readAll()).events.length, 1);
  await s.writeEvent({ ...ev, id: 'ef56ab78' });
  assert.equal((await s.readAll()).events.length, 2);
});

test('newId', () => {
  const ids = new Set();
  for (let i = 0; i < 1000; i++) { const id = newId(); assert.match(id, /^[a-z0-9]{8}$/); ids.add(id); }
  assert.equal(ids.size, 1000);
});

test('never persists _file', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  const name = await s.writeEvent({ ...ev, _file: 'old.json' });
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'events', name), 'utf8'))._file, undefined);
});

test('the unexpected count does not grow across reads', async () => {
  const root = await tmp(), s = new NodeFolderStore(root);
  await put(root, 'events/notes.txt', 'hello');
  await s.readAll(); await s.readAll();
  assert.equal(s.info().unexpected, 1);
});

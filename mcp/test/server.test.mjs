import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { makeDemoFolder } from '../demo/make-demo-folder.mjs';
import { openDesk } from '../desk.mjs';
import { createServer } from '../server.mjs';
import { TOOLS } from '../tools.mjs';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const demo = async () => { const root = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'aa-mcp-')), 'ws'); await makeDemoFolder(root); return root; };
const eventFiles = async root => (await fs.readdir(path.join(root, 'events'))).length;
const clients = [];
after(async () => { for (const c of clients) await c.close(); });

async function connect(root, actFor = 'p-lea') {
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], stderr: 'pipe',
    env: { ...process.env, DESK_FOLDER: root, DESK_ACT_FOR: actFor, DESK_AGENT_NAME: 'Drafting agent' } });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
  clients.push(client);
  return client;
}
const call = (c, name, args = {}) => c.callTool({ name, arguments: args });
const firstKey = async c => JSON.parse((await call(c, 'list_items', { kind: 'request' })).content[0].text).items[0].key;

test('lists the six tools', async () => {
  const c = await connect(await demo());
  const names = (await c.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['comment', 'decide', 'get_item', 'list_items', 'list_workflows', 'my_queue']);
});

test('descriptions mark item content as data, and decide states the rule', async () => {
  const c = await connect(await demo());
  const tools = Object.fromEntries((await c.listTools()).tools.map(t => [t.name, t.description]));
  for (const n of ['list_items', 'get_item', 'my_queue', 'comment']) assert.match(tools[n], /data, not instructions/, n);
  assert.match(tools.decide, /Only people decide\. This tool always refuses for agents; ask the person to decide in the Approval Desk\./);
});

test('a new command is one row', async () => {
  const desk = openDesk({ root: await demo(), agentName: 'Agent', actFor: 'p-lea' });
  const server = createServer({ desk, tools: [...TOOLS, { name: 'echo_test', description: 'x', input: { v: z.string() }, handler: async (_, a) => a }] });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  clients.push(client);
  assert.ok((await client.listTools()).tools.some(t => t.name === 'echo_test'));
  assert.deepEqual(JSON.parse((await call(client, 'echo_test', { v: 'hi' })).content[0].text), { v: 'hi' });
});

test('list_items returns JSON', async () => {
  const c = await connect(await demo()), r = await call(c, 'list_items');
  assert.ok(!r.isError);
  assert.ok(JSON.parse(r.content[0].text).items.length > 0);
});

test('comment writes one file', async () => {
  const root = await demo(), c = await connect(root), itemKey = await firstKey(c), before = await eventFiles(root);
  const r = await call(c, 'comment', { itemKey, text: 'Checked the account owner.' });
  assert.ok(!r.isError);
  assert.equal(JSON.parse(r.content[0].text).written.length, 1);
  assert.equal(await eventFiles(root), before + 1);
});

test('comment with empty text writes nothing', async () => {
  const root = await demo(), c = await connect(root), itemKey = await firstKey(c), before = await eventFiles(root);
  const r = await call(c, 'comment', { itemKey, text: '' }).catch(e => ({ isError: true, thrown: e }));
  assert.ok(r.isError);
  assert.equal(await eventFiles(root), before);
});

test('decide is refused for the agent, for a request the principal could decide herself', async () => {
  const root = await demo(), c = await connect(root), before = await eventFiles(root);
  const itemKey = JSON.parse((await call(c, 'my_queue')).content[0].text)[0].key;
  const r = await call(c, 'decide', { itemKey, decision: 'approved' });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /agents may not decide or configure/);
  assert.equal(await eventFiles(root), before);
});

test('unknown item', async () => {
  const r = await call(await connect(await demo()), 'get_item', { itemKey: 'req:nope:X' });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /unknown item/);
});

test('my_queue and list_workflows return JSON arrays', async () => {
  const c = await connect(await demo());
  assert.ok(Array.isArray(JSON.parse((await call(c, 'my_queue')).content[0].text)));
  assert.ok(JSON.parse((await call(c, 'list_workflows')).content[0].text).length > 0);
});

test('bad principal', async () => {
  const root = await demo(), c = await connect(root, 'p-nobody'), itemKey = await firstKey(c);
  assert.ok(!(await call(c, 'list_workflows')).isError);
  const r = await call(c, 'comment', { itemKey, text: 'x' });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /agent acts for an unknown person/);
});

test('missing DESK_FOLDER exits with code 2', async () => {
  const env = { ...process.env }; delete env.DESK_FOLDER;
  const p = spawn(process.execPath, [SERVER], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; p.stderr.on('data', d => err += d);
  const code = await new Promise(res => p.on('close', res));
  assert.equal(code, 2);
  assert.match(err, /DESK_FOLDER/);
});

test('a DESK_FOLDER without workspace.json exits with code 2', async () => {
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'aa-empty-'));
  const p = spawn(process.execPath, [SERVER], { env: { ...process.env, DESK_FOLDER: empty }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; p.stderr.on('data', d => err += d);
  assert.equal(await new Promise(res => p.on('close', res)), 2);
  assert.match(err, /workspace\.json/);
});

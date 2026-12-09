// DEMO ONLY. Builds a demo workspace folder from the browser demo data (tests/golden/demo.json) with stamps for
// everything, so the MCP server can be tried without a tenant. The stamps come from stamper.mjs, which invents the
// sign-in; in the tenant the stamp flow takes the real one.
// CLI: node mcp/demo/make-demo-folder.mjs <target>   (target must be missing or empty)
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeFolderStore } from '../folder-store.mjs';
import { newId } from '../ids.mjs';
import { stampFolder } from './stamper.mjs';

const ADMIN = 'sara.rossi@example.com', FLOW = 'flow@example.com';
// Stamp mode enforces separation of duties; the browser demo does not. Lea requested REQ-4101 (an import lists her as
// requestedBy), so her approval there would be invalid/self. In this folder Marc Weber (Security Officer) decides it.
const REATTRIBUTE = { n6azww4r: { by: 'Marc Weber', byId: 'p-marc' } };

export async function makeDemoFolder(target) {
  if ((await fs.readdir(target).catch(() => [])).length) throw new Error('target folder is not empty');
  const golden = JSON.parse(await fs.readFile(new URL('../../tests/golden/demo.json', import.meta.url), 'utf8'));
  await fs.mkdir(path.join(target, 'stamps'), { recursive: true });
  const put = (rel, o) => fs.writeFile(path.join(target, rel), JSON.stringify(o, null, 1));
  await put('workspace.json', { app: 'access-approvals', version: 1, createdAt: new Date().toISOString(), demo: true, demoAdmin: ADMIN, flowAccount: FLOW });
  await put('stamps/_bootstrap.json', { admins: [{ email: ADMIN }] });
  const store = new NodeFolderStore(target);
  const first = golden.events.map(e => e.at).sort()[0];
  const at = new Date(Date.parse(first) - 60000).toISOString();
  await store.writeEvent({ id: newId(), at, by: 'Sara Rossi', type: 'settings_set', payload: { key: 'flowAccounts', value: [FLOW] } });
  for (const e of golden.events) {
    const r = REATTRIBUTE[e.id];
    await store.writeEvent(r ? { ...e, by: r.by, payload: { ...e.payload, byId: r.byId } } : e);
  }
  // R14: only an Importer's imports count, and stamper.mjs signs the imports as Sara (the demo admin). Admin does
  // not imply Importer, so Sara gives herself `importer` (signed by her, as she is named in `by`) before the first import.
  const sara = golden.events.filter(e => e.type === 'person_upsert' && e.payload.email === ADMIN).sort((a, b) => a.at.localeCompare(b.at)).pop().payload;
  const firstImport = golden.imports.map(i => i.importedAt).sort()[0];
  await store.writeEvent({ id: newId(), at: new Date(Date.parse(firstImport) - 60000).toISOString(), by: 'Sara Rossi', type: 'person_upsert', payload: { ...sara, roles: [...sara.roles, 'importer'] } });
  for (const i of golden.imports) await store.writeImport(i);
  await stampFolder(target);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (!target) { console.error('usage: node mcp/demo/make-demo-folder.mjs <target>'); process.exit(2); }
  try { await makeDemoFolder(target); console.log('demo folder written'); } catch (e) { console.error(e.message); process.exit(1); }
}

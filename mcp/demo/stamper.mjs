// DEMO ONLY. Stands in for the identity stamp flow when there is no tenant: writes stamps/<eventId>.json for every
// event file and stamps/import-<importId>.json for every import file that has none yet, carrying the parsed file as
// `event` / `import` like the real flow, in the format of tests/fake-stamps.js. It invents the sign-in (`createdBy`)
// from the signer rule below, so it only ever writes in a folder whose workspace.json says "demo": true.
// In the tenant the Power Automate flow takes the REAL SharePoint sign-in; nothing here runs or applies there.
//
// Signer rule (first match wins):
//   1. actor.kind === 'agent'   -> e-mail of person actor.for (in the tenant the principal's machine uploads it)
//   2. approval_completed       -> workspace.flowAccount
//   3. payload.byId             -> that person's e-mail
//   4. a person named event.by  -> that person's e-mail
//   5. everything else (setup, imports) -> workspace.demoAdmin
// People are the person_upsert events in the folder, the latest per id.
// CLI: node mcp/demo/stamper.mjs <folder> [--watch]   (--watch: one pass per second until Ctrl-C)
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeFolderStore } from '../folder-store.mjs';

export async function stampFolder(root) {
  let ws;
  try { ws = JSON.parse(await fs.readFile(path.join(root, 'workspace.json'), 'utf8')); } catch { /* handled below */ }
  if (!ws || ws.demo !== true) throw new Error('not a demo folder');
  const { events, imports, stamps } = await new NodeFolderStore(root).readAll();
  const people = {};
  [...events].filter(e => e.type === 'person_upsert' && e.payload && e.payload.id).sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .forEach(e => { people[e.payload.id] = e.payload; });
  const list = Object.values(people), mail = p => (p && p.email) || null;
  const signer = e => {
    if (e.actor && e.actor.kind === 'agent') return mail(people[e.actor.for]) || ws.demoAdmin;
    if (e.type === 'approval_completed') return ws.flowAccount;
    const p = e.payload || {};
    if (p.byId && mail(people[p.byId])) return mail(people[p.byId]);
    return mail(list.find(x => x.name === e.by)) || ws.demoAdmin;
  };
  let n = 0;
  const put = async (key, x, kind, createdBy, created) => {
    if (stamps[key]) return;
    const { _file, ...body } = x;
    await fs.mkdir(path.join(root, 'stamps'), { recursive: true });
    await fs.writeFile(path.join(root, 'stamps', key + '.json'), JSON.stringify({ eventId: x.id, fileName: _file, itemId: 'item-' + x.id, createdBy, modifiedBy: createdBy, created, modified: created, versionLabel: '1.0', stampedAt: created, [kind]: body }, null, 1));
    n++;
  };
  // ids come from inside the files: only plain ids become part of a stamp path
  const okId = x => typeof x.id === 'string' && /^[a-z0-9]+$/.test(x.id) || (console.error(`skipped ${x._file || 'a file'}: unsafe id`), false);
  for (const e of events) if (okId(e)) await put(e.id, e, 'event', signer(e), e.at);
  for (const i of imports) if (okId(i)) await put('import-' + i.id, i, 'import', ws.demoAdmin, i.importedAt);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, flag] = process.argv.slice(2);
  if (!dir) { console.error('usage: node mcp/demo/stamper.mjs <folder> [--watch]'); process.exit(2); }
  const pass = async () => { const n = await stampFolder(dir); if (n) console.log(`stamped ${n}`); };
  try { await pass(); } catch (e) { console.error(e.message); process.exit(1); }
  if (flag === '--watch') setInterval(() => pass().catch(e => console.error(e.message)), 1000);
}

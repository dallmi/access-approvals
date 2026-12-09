// FolderStore reads stamps/<eventId>.json written by the identity flow (OPFS stands in for the synced folder).
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const http = require('http'); const fs = require('fs');
const APP = path.join(__dirname, '..', 'app/access-approvals.html');
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(APP)); }).listen(8769);
  const browser = await chromium.launch(); const errors = [];
  const p = await browser.newPage(); p.on('pageerror', e => errors.push(e.message));
  await p.goto('http://localhost:8769/#golden');
  const r = await p.evaluate(async () => {
    const { FolderStore, DemoStore, ListStore } = window.__aa.stores;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('stamptest', { create: true });
    const put = async (dir, name, text) => { const d = await root.getDirectoryHandle(dir, { create: true }); const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); };
    const s = new FolderStore(root);
    const out = { identity: s.identity, demo: new DemoStore().identity, lists: new ListStore('https://x.example.com').identity };
    await s.dir('events');
    out.noFolder = Object.keys((await s.loadNew()).stamps).length;           // no stamps/ folder: no error, no stamps
    await s.initWorkspace();                                                    // creates stamps/
    out.hasStampsDir = !!(await root.getDirectoryHandle('stamps'));
    const st = { eventId: 'abc123', fileName: 'x.json', createdBy: 'a@example.com', modifiedBy: 'a@example.com', created: '2026-02-01T10:03:00Z', modified: '2026-02-01T10:03:00Z', versionLabel: '1.0', stampedAt: '2026-02-01T10:05:00Z' };
    await put('stamps', 'abc123.json', JSON.stringify(st));
    await put('stamps', 'broken.json', '{ not json');
    await put('stamps', 'other.json', JSON.stringify({ ...st, eventId: 'mismatch' }));
    out.first = Object.keys((await s.loadNew()).stamps);
    out.again = Object.keys((await s.loadNew()).stamps);                        // unchanged: not returned again
    await new Promise(r => setTimeout(r, 20));
    await put('stamps', 'abc123.json', JSON.stringify({ ...st, versionLabel: '2.0' }));  // overwritten by the flow
    const n = await s.loadNew();
    out.changed = n.stamps.abc123 && n.stamps.abc123.versionLabel;
    // the site owner's list of first admins comes back as `_bootstrap`, not counted as unexpected
    const before = s.unexpected;
    await put('stamps', '_bootstrap.json', JSON.stringify({ admins: ['anna@example.com'] }));
    const b = await s.loadNew();
    out.bootstrap = b.stamps._bootstrap; out.bootstrapUnexpected = s.unexpected - before;
    out.bootstrapAgain = Object.keys((await s.loadNew()).stamps);
    // import stamps (stamps/import-<importId>.json) come back as `import-<id>`; imports carry their real file name
    const impName = '2026-02-01T10-00-00-000Z_anna_imp1.json';
    await put('stamps', 'import-imp1.json', JSON.stringify({ ...st, eventId: 'imp1', fileName: impName }));
    await put('stamps', 'import-imp2.json', JSON.stringify({ ...st, eventId: 'wrong', fileName: impName }));
    await put('stamps', 'import-Bad_1.json', JSON.stringify({ ...st, eventId: 'Bad_1', fileName: impName }));   // id outside [a-z0-9]
    const src = await (await root.getDirectoryHandle('imports')).getDirectoryHandle('portal', { create: true });
    const w = await (await src.getFileHandle(impName, { create: true })).createWritable(); await w.write(JSON.stringify({ id: 'imp1', sourceId: 'portal', importedAt: '2026-02-01T10:00:00Z', records: [] })); await w.close();
    const u0 = s.unexpected;
    const i = await s.loadNew();
    out.importStamps = Object.keys(i.stamps).sort(); out.importUnexpected = s.unexpected - u0;
    out.importFile = i.imports.map(x => x._file);
    const mine = { id: 'imp3', sourceId: 'portal', importedBy: 'Anna', importedAt: '2026-02-01T11:00:00Z', records: [] };
    await s.writeImport(mine);
    out.writtenFile = /_imp3\.json$/.test(mine._file);
    const back = JSON.parse(await (await (await src.getFileHandle(mine._file)).getFile()).text());
    out.persisted = '_file' in back;
    return out;
  });
  assert.deepStrictEqual(r, { identity: 'stamp', demo: 'demo', lists: 'author', noFolder: 0, hasStampsDir: true, first: ['abc123'], again: [], changed: '2.0', bootstrap: { admins: ['anna@example.com'] }, bootstrapUnexpected: 0, bootstrapAgain: [], importStamps: ['import-imp1'], importUnexpected: 2, importFile: ['2026-02-01T10-00-00-000Z_anna_imp1.json'], writtenFile: true, persisted: false });
  assert.deepStrictEqual(errors, []);
  console.log('stamps: ok');
  await browser.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });

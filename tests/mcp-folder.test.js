// Same folder, same answer: the MCP desk (Node) and the browser's folder mode read one demo folder and agree.
// A demo folder is built with Node, the desk writes an agent comment, the stamp stand-in stamps it; the folder is copied
// into OPFS (stands in for the synced folder) and opened in the page.
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path'); const os = require('os'); const fs = require('fs'); const http = require('http');
const { pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app/access-approvals.html');
const FOLDER = 'mcpdemo', AGENT = 'Drafting agent', AGENT_BY = 'Drafting agent (for Lea Brunner)';
const COMMENT = 'Checked the ticket: the beneficiary is on the list, no objection from my side.';

// every file of the folder as { rel, text }
function readTree(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory()
    ? readTree(path.join(dir, d.name), base)
    : [{ rel: path.relative(base, path.join(dir, d.name)).split(path.sep).join('/'), text: fs.readFileSync(path.join(dir, d.name), 'utf8') }]);
}

(async () => {
  const imp = f => import(pathToFileURL(path.join(ROOT, f)).href);
  const { makeDemoFolder } = await imp('mcp/demo/make-demo-folder.mjs');
  const { stampFolder } = await imp('mcp/demo/stamper.mjs');
  const { openDesk } = await imp('mcp/desk.mjs');

  // 1. a demo folder, 2. the agent comments on one request, then the stamp stand-in signs it
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-mcp-folder-')), dir = path.join(tmp, 'ws');
  await makeDemoFolder(dir);
  const desk = openDesk({ root: dir, agentName: AGENT, actFor: 'p-lea' });
  const requests = desk.listItems(await desk.load(), { kind: 'request', limit: 200 }).items;
  assert.ok(requests.length >= 3, 'demo folder has requests');
  const target = requests.find(r => r.state === 'none' && r.requestedBy !== 'Lea Brunner') || requests[0];
  const done = await desk.run({ type: 'comment', itemKey: target.key, text: COMMENT });
  assert.equal(done.written.length, 1, 'the comment was written');
  assert.equal(await stampFolder(dir), 1, 'only the agent event needed a stamp');
  const deskApprovals = Object.fromEntries(desk.listItems(await desk.load(), { kind: 'request', limit: 200 }).items.map(r => [r.key, r.approvals]));
  const files = readTree(dir);

  // 3. the same folder in the browser
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(APP)); }).listen(8771);
  const browser = await chromium.launch(); const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(f => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(f, { create: true }); }, FOLDER);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto('http://localhost:8771/#golden');
  await p.evaluate(async ({ folder, files }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    for (const f of files) {
      let d = root; const parts = f.rel.split('/'), name = parts.pop();
      for (const s of parts) d = await d.getDirectoryHandle(s, { create: true });
      const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(f.text); await w.close();
    }
  }, { folder: FOLDER, files });
  await p.click('[data-action=connect]'); await p.waitForTimeout(600);   // an existing workspace opens without the set-up question
  await p.evaluate(() => window.__aa.poll());

  const r = await p.evaluate(({ key }) => {
    const v = window.__aa.derive();
    const it = v.byKey.get(key);
    return {
      notes: it.notes,
      counted: Object.fromEntries(v.requests.map(x => [x.key, x.local.counted + '/' + x.local.need]))
    };
  }, { key: target.key });

  // 4. the agent's text is in the browser, written by the agent on Lea's behalf
  const mine = r.notes.filter(n => n.text === COMMENT);
  assert.equal(mine.length, 1, 'the agent comment shows once as a note');
  assert.equal(mine[0].by, AGENT_BY);
  // ...and it does not wait for confirmation: its stamp was read, so the activity list shows no pending badge for it
  await p.click('nav [data-tab=activity]');
  const row = await p.$$eval('#view tr', (trs, t) => trs.filter(tr => tr.innerText.includes(t)).map(tr => tr.innerText), COMMENT);
  assert.equal(row.length, 1, 'one activity row for the comment');
  assert.ok(row[0].includes(AGENT_BY), 'row names the agent and its principal');
  assert.ok(!/Awaiting confirmation/.test(row[0]), 'not awaiting confirmation: ' + row[0]);
  assert.ok(!/Invalid|Changed after creation/.test(row[0]), 'not invalid: ' + row[0]);
  // known until Plan 2: core namedPerson ignores event.actor.for, so the agent's label never matches the sign-in. When
  // core learns it, this assertion fails and is flipped to "no badge" (see docs/superpowers/plans/README.md, Plan 2).
  assert.ok(row[0].includes('Name ≠ sign-in'), 'agent row shows the name badge: ' + row[0]);

  // 5. every request: the browser's counted approvals equal the desk's
  assert.deepStrictEqual(r.counted, deskApprovals);
  assert.ok(Object.values(r.counted).some(v => !v.startsWith('0/')), 'at least one request has a counted approval, so the comparison is not all zeros');

  assert.deepStrictEqual(errors, []);
  console.log('mcp-folder: ok (' + requests.length + ' requests)');
  await browser.close(); srv.close(); fs.rmSync(tmp, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });

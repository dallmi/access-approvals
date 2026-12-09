const { chromium } = require('playwright');
const { stampAll } = require('./fake-stamps.js');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const http = require('http'); const fs = require('fs');
const APP = path.join(ROOT, 'app/access-approvals.html');
const S = path.join(ROOT, 'samples/');
const log = (...a) => console.log(...a);
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(APP)); }).listen(8768);
  const browser = await chromium.launch(); const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); }); };
  // ---- demo
  const d = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(d, 'demo');
  await d.goto('file://' + APP); await d.click('[data-action=demo]');
  await d.click('nav [data-tab=requests]');
  log('demo pills:', await d.$$eval('tbody tr', rs => rs.map(r => r.cells[0].innerText + '=' + (r.cells[9].innerText || '-')).join(' | ')));
  await d.click('nav [data-tab=settings]'); await d.selectOption('#s-mode', 'flow'); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(200);
  await d.click('nav [data-tab=overview]');
  const kpiText = await d.$$eval('.kpi', ks => ks[4].innerText.replace(/\n/g, ' '));
  log('flow-mode KPI:', kpiText);
  await d.click('.kpi >> nth=4'); log('not-sent list:', await d.$$eval('tbody tr', r => r.length), '| checkbox:', await d.isChecked('[data-change=notsent]'));
  // N1: the demo requests are pinned to local mode, so none of them is "not sent" although the global mode is flow
  if (await d.$$eval('tbody tr', r => r.filter(x => x.cells.length > 1).length) !== 0) throw new Error('N1: a request pinned to local mode is listed as not sent');
  if (!/NOT SENT YET\s*0/i.test(kpiText)) throw new Error('N1: the Not sent yet KPI counts requests pinned to local mode');
  await d.uncheck('[data-change=notsent]'); await d.waitForTimeout(100);
  await d.click('tbody tr'); await d.waitForTimeout(200);
  // U1: the demo requests were imported while the mode was local, so their pinned definition is local: no Send button,
  // although the global setting now says flow (an item keeps the mode it was imported under)
  if (await d.$('[data-action=sendApproval]')) throw new Error('U1: an item pinned to local mode offers no Send to approvers after the global mode changes');
  log('drawer has Send button:', false, '| local approve buttons:', !!(await d.$('[data-action=decide]')));
  await d.screenshot({ path: 'f-drawer.png' });
  // ---- folder mode with a simulated flow result
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('flowtest', { create: true }); });
  const a = await ctx.newPage(); watch(a, 'A');
  // Lea sets up the folder and is its admin: the fake identity flow stamps her events (#golden exposes poll)
  const stamp = () => stampAll(a, 'flowtest', 'lea@example.com');
  await a.goto('http://localhost:8768/#golden'); await a.click('[data-action=connect]'); await a.click('[data-action=modalYes]'); await a.waitForTimeout(400);
  await stamp();
  // Lea imports below, so she holds `importer` (R14)
  for (const [n, e, rs] of [['Lea Brunner', 'lea@example.com', ['r-comms', 'importer']], ['Marc Weber', 'marc@example.com', ['r-sec']]]) {
    await a.click('[data-action=editPerson]'); await a.fill('#pe-n', n); await a.fill('#pe-e', e); for (const r of rs) await a.check(`.pe-r[value=${r}]`); await a.click('[data-action=savePerson]'); await a.waitForTimeout(250);
    await stamp();
  }
  await a.selectOption('#s-mode', 'flow'); await a.click('[data-action=saveSettings]'); await a.waitForTimeout(200);
  await stamp();
  await a.click('nav [data-tab=import]'); await a.setInputFiles('#fileIn', S + 'sample-requests.json'); await a.waitForTimeout(400);
  await a.selectOption('[data-wiz=kind]', 'request'); await a.waitForTimeout(150); await a.fill('[data-wiz=newName]', 'Request portal'); await a.click('[data-action=wizCommit]'); await a.waitForTimeout(400);
  await stamp();
  await a.click('nav [data-tab=requests]'); await a.click('tbody tr'); await a.waitForTimeout(200);
  const reqId = await a.$eval('#drawer dl dd', e => e.textContent);
  if (!(await a.$('[data-action=sendApproval]'))) throw new Error('U1: an open request pinned to flow mode offers Send to approvers');
  log('folder: opened', reqId, '| approvers hint:', await a.$eval('#drawer', e => (e.innerText.match(/approval for ([^.]*)/) || [])[1]));
  await a.click('[data-action=sendApproval]'); await a.waitForTimeout(300);
  await stamp();
  // U2: "who could approve" uses the decide checks: a request in flow mode shows the flow reason, not "may decide"
  await a.click('[data-action=closeDrawer]'); await a.click('nav [data-tab=settings]'); await a.click('[data-action=settingsTab][data-sub=workflows]');
  const opts = await a.$$eval('#wf-who option', o => o.map(x => x.value).filter(Boolean));
  await a.selectOption('#wf-who', opts[0]); await a.waitForTimeout(150);
  const whoOut = await a.$eval('#wf-who-out', e => e.innerText);
  if (!/decided via Power Automate|already sent to approvers/.test(whoOut) || /may decide/.test(whoOut)) throw new Error('U2: who could approve shows the flow reason: ' + whoOut);
  log('who could (U2):', whoOut.replace(/\n/g, ' | '));
  await a.click('nav [data-tab=requests]'); await a.click('tbody tr'); await a.waitForTimeout(200);   // back to the request
  const ev = await a.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('flowtest'); const e = await r.getDirectoryHandle('events'); for await (const [n, h] of e.entries()) { const j = JSON.parse(await (await h.getFile()).text()); if (j.type === 'approval_requested') return { n, j }; } });
  log('request file:', ev.n, '| payload keys:', Object.keys(ev.j.payload).join(','), '| emails:', ev.j.payload.approverEmails.join(';'));
  // simulate the flow: file name exactly as the flow expression builds it (7 fractional digits)
  await a.evaluate(async (req) => {
    const now = new Date(); const iso = now.toISOString().replace('Z', '0000Z'); // .1234567Z like utcNow()
    const name = iso.replace(/:/g, '-').replace(/\./g, '-') + '_power-automate_' + 'ab12cd34' + '.json';
    const body = { id: 'ab12cd34', type: 'approval_completed', at: iso, by: 'Power Automate', payload: { itemKey: req.payload.itemKey, requestEventId: req.id, outcome: 'approved', responses: [{ name: 'Marc Weber', email: 'marc@example.com', response: 'Approve', comments: 'Fine', at: iso }] } };
    const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('flowtest'); const e = await r.getDirectoryHandle('events');
    const put = async (dir, n, obj) => { const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(JSON.stringify(obj)); await w.close(); };
    await put(e, name, body);
    // a flow result counts only when its file was created by a flow account (settings.flowAccounts) - the stamp says who;
    // the flowAccounts setting itself counts only from an admin (stamped as Lea below)
    const setAt = new Date(now.getTime() - 1000).toISOString();
    await put(e, setAt.replace(/[:.]/g, '-') + '_lea-brunner_fa12cd34.json', { id: 'fa12cd34', type: 'settings_set', at: setAt, by: 'Lea Brunner', payload: { key: 'flowAccounts', value: ['flow@example.com'] } });
    const stamps = await r.getDirectoryHandle('stamps', { create: true });
    await put(stamps, 'ab12cd34.json', { eventId: 'ab12cd34', fileName: name, createdBy: 'flow@example.com', modifiedBy: 'flow@example.com', created: iso, modified: iso, versionLabel: '1.0', stampedAt: iso });
    window.__flowName = name;
  }, ev.j);
  log('simulated flow file:', await a.evaluate(() => window.__flowName));
  log('stamped as the admin:', await stamp());   // the settings_set; the result already carries the flow's stamp
  await a.waitForTimeout(500);
  log('drawer after poll:', await a.$eval('#drawer', e => (e.innerText.match(/(Approved|Rejected) via Power Automate[^\n]*/) || ['NOT SHOWN'])[0]));
  log('responder line:', await a.$eval('#drawer', e => (e.innerText.match(/Marc Weber[^\n]*/) || ['-'])[0]));
  await a.click('[data-action=closeDrawer]'); await a.check('[data-change=showAll]');
  log('list pill:', await a.$$eval('tbody tr', rs => rs.map(r => r.cells[9].innerText).filter(Boolean).join(' | ')));
  await a.click('nav [data-tab=activity]'); log('activity:', await a.$eval('tbody tr', r => r.innerText.replace(/\t/g, ' ')));
  log('ERRORS:', errors.length ? errors : 'none');
  await browser.close(); srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

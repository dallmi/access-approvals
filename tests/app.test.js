const { chromium } = require('playwright');
const { stampAll } = require('./fake-stamps.js');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const http = require('http'); const fs = require('fs');
const APP = path.join(ROOT, 'app/access-approvals.html');
const S = path.join(ROOT, 'samples/');
const log = (...a) => console.log(...a);
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, {'Content-Type':'text/html'}); r.end(fs.readFileSync(APP)); }).listen(8766);
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ' console: ' + m.text()); }); };

  // ---------- DEMO (file://) ----------
  const d = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 }); watch(d, 'demo');
  await d.goto('file://' + APP);
  await d.click('[data-action=demo]'); await d.waitForTimeout(300);
  log('KPIs:', (await d.$$eval('.kpi', ks => ks.map(k => k.querySelector('.l').textContent + '=' + k.querySelector('.v').textContent))).join(' | '));
  log('Attention items:', await d.$$eval('.attn li', l => l.length), '| freshness:', await d.$$eval('.fresh>div', l => l.map(x => x.className || 'fresh').join(',')));
  await d.screenshot({ path: 'a-overview.png', fullPage: true });
  // ---- metrics card (Task 4) ----
  const must = (ok, msg) => { if (!ok) throw new Error('ASSERT: ' + msg); };
  const card = await d.$eval('main', m => { const c = [...m.querySelectorAll('.card')].find(x => /How approvals perform/.test(x.innerText)); return c ? { text: c.innerText, rows: c.querySelectorAll('table tbody tr').length, kpis: [...c.querySelectorAll('.kpi')].map(k => k.querySelector('.l').textContent + '=' + k.querySelector('.v').textContent) } : null; });
  must(card, 'overview shows the performance card'); must(/last 90 days/.test(card.text), 'sub-title last 90 days');
  must(card.kpis.length === 4, 'four KPIs, got ' + card.kpis.length); must(/^Decided=\d+$/.test(card.kpis[0]), 'Decided shows a number: ' + card.kpis[0]);
  must(card.rows === 6, 'month table has 6 rows, got ' + card.rows); must(/Open by age/.test(card.text) && /Rotations on time/.test(card.text), 'open-by-age and rotations lines');
  must(/set a baseline in Settings/.test(card.text), 'baseline hint before it is set'); must(!/NaN|undefined|null/.test(card.text), 'no NaN/undefined/null in card');
  await d.click('nav [data-tab=settings]');
  await d.fill('[data-setting=baselineDaysToDecision]', '5'); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(300);
  await d.click('nav [data-tab=overview]');
  must(/e-mail process: 5 days/.test(await d.$eval('main', m => m.innerText)), 'baseline appears after it is set');
  await d.click('nav [data-tab=settings]'); await d.fill('[data-setting=baselineDaysToDecision]', ''); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(300);
  await d.click('nav [data-tab=overview]');
  must(/set a baseline in Settings/.test(await d.$eval('main', m => m.innerText)), 'empty baseline clears it');
  await d.click('nav [data-tab=rotations]'); log('rotation rows:', await d.$$eval('tbody tr', r => r.length));
  await d.fill('#q-rotations', 'cfo'); log('after search cfo:', await d.$$eval('tbody tr', r => r.length));
  await d.fill('#q-rotations', '');
  await d.click('th[data-sort="rotations:accountName"]'); log('sorted first:', await d.$eval('tbody tr td', t => t.textContent));
  await d.selectOption('[data-change=me]', 'p-lea');
  await d.click('nav [data-tab=requests]');
  log('pending requests:', await d.$$eval('tbody tr', r => r.length));
  await d.check('[data-change=mine]'); const mineN = await d.$$eval('tbody tr', r => r.length); log('waiting for Lea:', mineN);
  await d.click('tbody tr'); await d.waitForTimeout(250);
  const canApprove = await d.$('[data-action=decide][data-decision=approved]');
  log('drawer has approve button:', !!canApprove);
  if (canApprove) { await d.fill('#decComment', 'Fine for Q1'); await canApprove.click(); await d.waitForTimeout(200); log('after approve, recorded:', await d.$eval('#drawer', e => /Approved here|approvals/.test(e.innerText))); }
  await d.fill('#noteText', 'Checked with requester'); await d.click('[data-action=addNote]'); await d.waitForTimeout(150);
  log('drawer notes:', await d.$eval('#drawer', e => (e.innerText.match(/Notes \((\d+)\)/) || [])[1]));
  await d.screenshot({ path: 'a-drawer.png' });
  await d.click('[data-action=closeDrawer]');
  await d.click('nav [data-tab=accounts]'); log('accounts:', await d.$$eval('tbody tr', r => r.length));
  await d.click('nav [data-tab=settings]'); await d.screenshot({ path: 'a-settings.png', fullPage: true });
  await d.click('nav [data-tab=activity]'); log('activity rows:', await d.$$eval('tbody tr', r => r.length));
  // Lea must not approve a request she cannot (Rotation type, not her role)
  // ---- U1: the Send button follows the item's pinned approval mode, not the global setting; U3: empty grant fields
  await d.click('nav [data-tab=requests]'); await d.uncheck('[data-change=mine]'); await d.check('[data-change=showAll]');
  const approvedRow = await d.$('tbody tr:has-text("Approved here")'); must(approvedRow, 'U1: a request approved here exists');
  await d.click('nav [data-tab=settings]'); await d.selectOption('#s-mode', 'flow'); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(200);
  await d.click('nav [data-tab=requests]'); await d.waitForTimeout(100);
  await d.click('tbody tr:has-text("Approved here")'); await d.waitForTimeout(200);
  must(!(await d.$('[data-action=sendApproval]')), 'U1: no Send to approvers on an approved request, even with the global mode on flow');
  await d.click('[data-action=closeDrawer]');
  // U2: REQ-4109 was sent to the flow: "who could approve" gives that reason, not "may decide"
  await d.click('nav [data-tab=settings]'); await d.click('[data-action=settingsTab][data-sub=workflows]');
  await d.selectOption('#wf-who', { label: (await d.$$eval('#wf-who option', o => o.map(x => x.textContent).find(t => t.startsWith('REQ-4109')))) }); await d.waitForTimeout(150);
  const who4109 = await d.$eval('#wf-who-out', e => e.innerText);
  must(/already sent to approvers/.test(who4109) && !/may decide/.test(who4109), 'U2: sent-to-flow reason: ' + who4109);
  await d.click('nav [data-tab=settings]'); await d.click('[data-action=settingsTab][data-sub=general]');
  await d.click('[data-action=editRole]:not([data-id])'); await d.fill('#ro-n', 'Empty grant role'); await d.fill('#ro-t', 'New access'); await d.fill('#ro-p', '');
  await d.click('[data-action=saveRole]'); await d.waitForTimeout(200);
  must(/Enter \* for all, or at least one value/.test(await d.$eval('#toast', t => t.textContent)), 'U3: empty platforms field is refused with the toast');
  must(await d.$('#modal #ro-n'), 'U3: the editor stays open');
  await d.fill('#ro-p', '*'); await d.fill('#ro-t', ''); await d.click('[data-action=saveRole]'); await d.waitForTimeout(200);
  must(/Enter \* for all, or at least one value/.test(await d.$eval('#toast', t => t.textContent)) && await d.$('#modal #ro-n'), 'U3: empty request types field is refused too');
  await d.click('[data-action=modalNo]');
  must(!(await d.$eval('#view', v => v.innerText)).includes('Empty grant role'), 'U3: nothing was written');
  // ---- row filter per source: applied, previewed, remembered ----
  {
    const csv = Buffer.from('Account;Platform;Last rotated;Team\nteamx_one;Portal;2026-11-01;Social\nteamx_two;Portal;2026-11-02;Social\nother_one;Portal;2026-11-03;Other\n');
    await d.click('nav [data-tab=import]');
    await d.setInputFiles('#fileIn', { name: 'global-export.csv', mimeType: 'text/csv', buffer: csv }); await d.waitForTimeout(400);
    await d.fill('[data-wiz=newName]', 'Global export');
    must(/3 records will be imported/.test(await d.$eval('#modal', m => m.innerText)), 'row filter: no filter keeps all 3 rows');
    await d.click('[data-action=rfAdd]'); await d.waitForTimeout(100);
    await d.selectOption('[data-rf=column]', 'Team'); await d.waitForTimeout(100);
    await d.fill('[data-rf=value]', 'Social'); await d.press('[data-rf=value]', 'Tab'); await d.waitForTimeout(150);
    let mt = await d.$eval('#modal', m => m.innerText);
    must(/2 rows kept, 1 filtered out/.test(mt), 'row filter preview: ' + mt.slice(-400));
    await d.click('[data-action=wizCommit]'); await d.waitForTimeout(400);
    await d.click('nav [data-tab=rotations]'); await d.fill('#q-rotations', 'teamx_');
    must((await d.$$eval('tbody tr', r => r.length)) === 2, 'row filter: the Rotations tab shows 2 rows');
    await d.fill('#q-rotations', '');
    await d.click('nav [data-tab=import]');
    await d.setInputFiles('#fileIn', { name: 'global-export.csv', mimeType: 'text/csv', buffer: csv }); await d.waitForTimeout(400);
    must((await d.$eval('[data-rf=column]', e => e.value)) === 'Team' && (await d.$eval('[data-rf=value]', e => e.value)) === 'Social', 'row filter: pre-filled on the next import');
    // a filter column that is not in the export blocks the import
    await d.click('[data-action=wizCancel]');
    const csv2 = Buffer.from('Account;Platform;Last rotated\nteamx_one;Portal;2026-11-01\n');
    await d.setInputFiles('#fileIn', { name: 'global-export.csv', mimeType: 'text/csv', buffer: csv2 }); await d.waitForTimeout(400);
    mt = await d.$eval('#modal', m => m.innerText);
    must(/Filter column .Team. is not in this export/.test(mt) && await d.isDisabled('[data-action=wizCommit]'), 'row filter: missing filter column blocks the import');
    await d.click('[data-action=wizCancel]');
  }
  // ---------- FOLDER MODE (OPFS stands in for the synced folder) ----------
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('shared', { create: true }); });
  const a = await ctx.newPage(); watch(a, 'A');
  // #golden exposes poll for the fake identity flow: configuration counts once the admin's sign-in is stamped on it
  const stamp = () => stampAll(a, 'shared', 'anna@example.com');
  await a.goto('http://localhost:8766/#golden');
  await a.click('[data-action=connect]'); await a.waitForTimeout(300);
  log('setup prompt:', await a.$eval('#modal h3', e => e.textContent));
  await a.click('[data-action=modalYes]'); await a.waitForTimeout(500);
  log('landed on tab:', await a.$eval('nav button.active', e => e.textContent));
  log('stamped setup events:', await stamp());
  must(!/NaN/.test(await a.$eval('main', m => m.innerText)), 'fresh workspace has no NaN');
  const emptyHtml = await a.evaluate(() => window.__aa.metricsCard({ requests: [], rotations: [] }));
  must(!/NaN|undefined|null/.test(emptyHtml) && /—/.test(emptyHtml), 'empty metrics show dashes, not NaN');
  await a.click('[data-action=editPerson]'); await a.fill('#pe-n', 'Anna Keller'); await a.fill('#pe-e', 'anna@example.com');
  await a.check('.pe-r[value=r-lead]'); await a.check('.pe-r[value=importer]'); await a.click('[data-action=savePerson]'); await a.waitForTimeout(300);   // Anna imports below (R14)
  await stamp();
  log('me set to:', await a.$eval('[data-change=me]', s => s.options[s.selectedIndex].text));
  await a.click('nav [data-tab=import]');
  for (const f of ['sample-rotations.csv', 'sample-requests.json', 'sample-access.xlsx']) {
    await a.setInputFiles('#fileIn', S + f); await a.waitForTimeout(500);
    const info = await a.$eval('#modal', m => ({ head: m.querySelector('select[data-wiz=headerRow]').value, kind: (m.querySelector('select[data-wiz=kind]') || {}).value, maps: [...m.querySelectorAll('[data-map]')].map(s => s.dataset.map + '=' + (s.value || '-')).join(' '), prev: (m.innerText.match(/(\d+) records will be imported[^\n]*/) || [''])[0] }));
    log(f, JSON.stringify(info));
    if (f === 'sample-rotations.csv') await a.fill('[data-wiz=newName]', 'Rotation report');
    if (f === 'sample-requests.json') { await a.selectOption('[data-wiz=kind]', 'request'); await a.waitForTimeout(200); await a.fill('[data-wiz=newName]', 'Request portal');
      log('  after kind=request:', await a.$eval('#modal', m => [...m.querySelectorAll('[data-map]')].map(s => s.dataset.map + '=' + (s.value || '-')).join(' ')), '|', await a.$eval('#modal', m => (m.innerText.match(/(\d+) records will be imported[^\n]*/) || [''])[0]));
      log('  status values:', await a.$$eval('[data-status]', s => s.map(x => x.dataset.status + '→' + x.value).join(', '))); }
    if (f === 'sample-access.xlsx') { await a.selectOption('[data-wiz=kind]', 'access'); await a.waitForTimeout(200); await a.fill('[data-wiz=newName]', 'Access register');
      log('  after kind=access:', await a.$eval('#modal', m => (m.innerText.match(/(\d+) records will be imported[^\n]*/) || [''])[0])); }
    const btn = await a.$('[data-action=wizCommit]'); log('  commit enabled:', !(await btn.isDisabled()));
    await a.screenshot({ path: 'a-wizard-' + f.split('.')[1] + '.png', fullPage: true });
    await btn.click(); await a.waitForTimeout(500);
    await stamp();
  }
  log('sources:', await a.$$eval('tbody tr', r => r.length), '| overlay open:', await a.$eval('#overlay', o => o.className), '| toast:', await a.$eval('#toast', t => t.textContent), '| modal:', await a.$eval('#modal', m => m.innerText.slice(0, 200)), '| errors:', JSON.stringify(errors));
  await a.click('nav [data-tab=overview]'); await a.screenshot({ path: 'a-folder-overview.png', fullPage: true });
  log('folder KPIs:', (await a.$$eval('.kpi', ks => ks.map(k => k.querySelector('.v').textContent))).join(','));
  await a.waitForTimeout(2500);
  const files = await a.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared'); const out = []; const walk = async (d, p) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, p + n + '/'); else out.push(p + n); } }; await walk(r, ''); return out; });
  log('files in folder:', files.length, files.filter(f => !f.startsWith('events/')).join(' | '));
  const digest = await a.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared'); const f = await (await (await r.getDirectoryHandle('state')).getFileHandle('digest.json')).getFile(); return JSON.parse(await f.text()); });
  log('digest:', Object.entries(digest).map(([k, v]) => k + ':' + (Array.isArray(v) ? v.length : typeof v === 'object' ? 'obj' : v)).join(' '));

  // second team member in another tab (same "synced" folder)
  const b = await ctx.newPage(); watch(b, 'B');
  await b.goto('http://localhost:8766/'); await b.waitForTimeout(300);
  log('B sees reconnect:', await b.$eval('#btnReconnect', e => e.style.display !== 'none' ? e.textContent : 'hidden'));
  await b.click('#btnReconnect'); await b.waitForTimeout(500);
  log('B KPIs:', (await b.$$eval('.kpi', ks => ks.map(k => k.querySelector('.v').textContent))).join(','));
  // A adds a note; B picks it up on next poll
  await a.click('nav [data-tab=rotations]'); await a.click('tbody tr'); await a.fill('#noteText', 'Rotation booked for Monday'); await a.click('[data-action=addNote]');
  await b.waitForTimeout(16000);
  await b.click('nav [data-tab=activity]');
  log('B activity has note:', await b.$eval('main', m => m.innerText.includes('Rotation booked for Monday')));
  log('ERRORS:', errors.length ? errors : 'none');
  await browser.close(); srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

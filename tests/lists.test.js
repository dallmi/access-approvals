const { chromium } = require('playwright');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const APP = path.join(ROOT, 'app/access-approvals.html');
const S = path.join(ROOT, 'samples/');
const PORT = 8767, URL_ = `http://localhost:${PORT}/sites/aa/SiteAssets/access-approvals.html`;
const log = (...a) => console.log(...a);
const sp = require('./sp-mock.js')(PORT, APP);
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ' console: ' + m.text()); }); };
  const kpis = async p => (await p.$$eval('nav button', bs => bs.map(b => b.dataset.tab + '=' + ((b.querySelector('.count') || {}).textContent || '0')))).join(',');
  const who = async p => (await p.$eval('#who', e => e.innerText.replace(/\s+/g, ' '))) + ' | picker: ' + !!(await p.$('[data-change=me]'));

  // ---------- A: first user sets up the lists ----------
  const ca = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ca.addCookies([{ name: 'user', value: 'alice', url: `http://localhost:${PORT}` }]);
  const a = await ca.newPage(); watch(a, 'A');
  await a.goto(URL_);
  await a.click('[data-action=spConnect]'); await a.waitForTimeout(200);
  log('prefilled site:', await a.$eval('#sp-url', e => e.value));
  await a.click('[data-action=spGo]'); await a.waitForTimeout(500);
  log('setup prompt:', await a.$eval('#modal', e => e.innerText.replace(/\s+/g, ' ')));
  await a.click('[data-action=modalYes]'); await a.waitForTimeout(800);
  log('lists created:', Object.entries(sp.st.lists).map(([k, l]) => k + '[' + l.fields.slice(5).join(',') + '] items=' + l.items.length).join(' | '));
  log('header:', await a.$eval('#hdr', e => e.innerText.replace(/\s+/g, ' ')));
  // add team: Ben first (no auto-me), then Anna (matches the signed-in e-mail)
  await a.click('[data-action=editPerson]'); await a.fill('#pe-n', 'Ben Roth'); await a.fill('#pe-e', 'ben@example.com'); await a.check('.pe-r[value=r-sec]'); await a.click('[data-action=savePerson]'); await a.waitForTimeout(300);
  await a.evaluate(() => localStorage.removeItem('aa_me'));
  await a.click('[data-action=editPerson]'); await a.fill('#pe-n', 'Anna Keller'); await a.fill('#pe-e', 'anna@example.com'); await a.check('.pe-r[value=r-lead]'); await a.check('.pe-r[value=importer]'); await a.click('[data-action=savePerson]'); await a.waitForTimeout(300);   // Anna imports below (R14)
  log('A "you are":', await who(a));
  await a.click('nav [data-tab=import]');
  for (const [f, kind, name] of [['sample-rotations.csv', null, 'Rotation report'], ['sample-requests.json', 'request', 'Request portal'], ['sample-access.xlsx', 'access', 'Access register']]) {
    await a.setInputFiles('#fileIn', S + f); await a.waitForTimeout(500);
    if (kind) { await a.selectOption('[data-wiz=kind]', kind); await a.waitForTimeout(200); }
    await a.fill('[data-wiz=newName]', name);
    await a.click('[data-action=wizCommit]'); await a.waitForTimeout(700);
  }
  log('A KPIs:', await kpis(a), '| toast:', await a.$eval('#toast', t => t.textContent));
  await a.waitForTimeout(2500);
  const L = sp.st.lists;
  log('AA_Events items:', L.AA_Events.items.length, '| types:', [...new Set(L.AA_Events.items.map(i => i.EventType))].join(','));
  log('AA_Imports items:', L.AA_Imports.items.map(i => `${i.SourceName}/${i.SourceKind}/${i.RecordCount}/att=${Object.keys(i.att)}`).join(' | '));
  const dg = L.AA_State.items[0]; const digest = JSON.parse(dg.att['digest.json']);
  log('AA_State:', dg.Title, '| digest:', Object.entries(digest).map(([k, v]) => k + ':' + (Array.isArray(v) ? v.length : typeof v === 'object' ? 'obj' : v)).join(' '));

  // ---------- B: second user, other browser, signed in as Ben ----------
  const cb = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await cb.addCookies([{ name: 'user', value: 'bob', url: `http://localhost:${PORT}` }]);
  const b = await cb.newPage(); watch(b, 'B');
  await b.goto(URL_);
  await b.click('[data-action=spConnect]'); await b.click('[data-action=spGo]'); await b.waitForTimeout(1200);
  log('B modal open after connect (should be none):', await b.$eval('#overlay', o => o.classList.contains('open')));
  log('B KPIs:', await kpis(b), '| B "you are":', await who(b));

  // write-token expiry: rotate digest on the server, then B writes a note → must retry transparently
  await fetch(`http://localhost:${PORT}/__rotate`);
  await b.click('nav [data-tab=rotations]'); await b.click('tbody tr'); await b.fill('#noteText', 'Rotation booked for Monday'); await b.click('[data-action=addNote]'); await b.waitForTimeout(500);
  log('B note stored after digest rotation:', L.AA_Events.items.some(i => i.EventType === 'note_added' && /Monday/.test(i.Payload)), '| author:', L.AA_Events.items.at(-1).Author.Title);

  // simulated Power Automate: flow creates an approval_completed item for a pending request
  await a.click('nav [data-tab=requests]'); await a.click('tbody tr'); await a.waitForTimeout(200);
  const key = await a.evaluate(() => document.querySelector('#drawer [data-action=addNote]') && document.querySelector('#drawer').dataset.key || null);
  const itemKey = key || await a.evaluate(() => (document.querySelector('tbody tr') || {}).dataset.key);
  L.AA_Events.items.push({ Id: L.AA_Events.next++, Title: 'flow' + Date.now(), EventType: 'approval_completed', ItemKey: itemKey, EventAt: new Date().toISOString(), EventBy: 'Power Automate', Payload: JSON.stringify({ itemKey, outcome: 'approved', responses: [{ name: 'Ben Roth', email: 'ben@example.com', response: 'Approve', comments: 'ok', at: new Date().toISOString() }] }), Created: new Date().toISOString(), Author: { Title: 'Flow', EMail: 'flow@example.com' }, att: {} });
  await a.click('[data-action=closeDrawer]');
  await a.waitForTimeout(16000);
  await a.click('nav [data-tab=activity]');
  const act = await a.$eval('main', m => m.innerText);
  log('A sees B note via poll:', act.includes('Rotation booked for Monday'), '| flow line:', (act.match(/approved request[^\n]*/) || [''])[0]);
  log('A sync label:', await a.$eval('#syncInfo', e => e.textContent));
  log('paging used:', sp.st.log.some(x => /skiptoken/.test(x)) || 'n/a (log keeps path only)');
  await a.screenshot({ path: 'l-activity.png' }); log('activity signed-in tags:', await a.$$eval('main .small', e => e.filter(x => /signed in as/.test(x.textContent)).length)); await a.click('nav [data-tab=home]'); await a.screenshot({ path: 'l-home.png', fullPage: true });

  // ---------- page opened from disk: must explain, not crash ----------
  const f = await browser.newPage(); watch(f, 'file');
  await f.goto('file://' + APP);
  log('file:// landing note:', await f.$eval('main', m => /opened from your disk/.test(m.innerText)));
  await f.click('[data-action=spConnect]'); await f.fill('#sp-url', `http://localhost:${PORT}/sites/aa`); await f.click('[data-action=spGo]'); await f.waitForTimeout(800);
  log('file:// result:', await f.$eval('#modal', m => m.innerText.replace(/\s+/g, ' ').slice(0, 160)));
  await f.screenshot({ path: 'l-blocked.png' });
  await f.click('[data-action=modalNo]');
  await f.click('[data-action=spConnect]'); await f.fill('#sp-url', `https://contoso.sharepoint.com/sites/x`); await f.click('[data-action=spGo]'); await f.waitForTimeout(1500);
  log('file:// https result:', await f.$eval('#modal', m => m.innerText.replace(/\s+/g, ' ').slice(0, 120)));

  const expected = e => /^(A|B) console: Failed to load resource: the server responded with a status of (404|403)/.test(e); // lists not created yet; expired write token
  const realErrors = errors.filter(e => !expected(e) && !/file:.*(CORS|Failed to fetch|net::ERR|blocked)/i.test(e) && !/^file console: (Access to fetch|Failed to load resource)/.test(e));
  log('ERRORS:', realErrors.length ? realErrors : 'none', '| expected and ignored:', errors.length - realErrors.length);
  await browser.close(); sp.srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

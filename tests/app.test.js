const { chromium } = require('playwright');
const { nav } = require('./nav.js');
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
  log('nav counts:', (await d.$$eval('nav button', bs => bs.map(b => b.dataset.tab + '=' + ((b.querySelector('.count') || {}).textContent || '0')))).join(','));
  await d.selectOption('[data-change=me]', 'p-anna');   // the demo's admin: the home screen adds the team block
  log('home (Anna):', await d.$eval('.page-title', e => e.textContent), '| team rows:', await d.$$eval('.side .rows li', l => l.length));
  await d.screenshot({ path: 'a-home.png', fullPage: true });
  // ---- metrics card (Task 4): on its own page, Performance ----
  await nav(d, 'performance');
  const must = (ok, msg) => { if (!ok) throw new Error('ASSERT: ' + msg); };
  const card = await d.$eval('main', m => { const c = [...m.querySelectorAll('.card')].find(x => /How approvals perform/.test(x.innerText)); return c ? { text: c.innerText, rows: c.querySelectorAll('table tbody tr').length, kpis: [...c.querySelectorAll('.kpi')].map(k => k.querySelector('.l').textContent + '=' + k.querySelector('.v').textContent) } : null; });
  must(card, 'the Performance page shows the performance card'); must(/last 90 days/.test(card.text), 'sub-title last 90 days');
  must(card.kpis.length === 4, 'four KPIs, got ' + card.kpis.length); must(/^Decided=\d+$/.test(card.kpis[0]), 'Decided shows a number: ' + card.kpis[0]);
  must(card.rows === 6, 'month table has 6 rows, got ' + card.rows); must(/Open by age/.test(card.text) && /Rotations on time/.test(card.text), 'open-by-age and rotations lines');
  must(/set a baseline in Settings/.test(card.text), 'baseline hint before it is set'); must(!/NaN|undefined|null/.test(card.text), 'no NaN/undefined/null in card');
  await nav(d, 'settings');
  await d.fill('[data-setting=baselineDaysToDecision]', '5'); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(300);
  await nav(d, 'performance');
  must(/e-mail process: 5 days/.test(await d.$eval('main', m => m.innerText)), 'baseline appears after it is set');
  await nav(d, 'settings'); await d.fill('[data-setting=baselineDaysToDecision]', ''); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(300);
  await nav(d, 'performance');
  must(/set a baseline in Settings/.test(await d.$eval('main', m => m.innerText)), 'empty baseline clears it');
  await nav(d, 'rotations'); log('rotation rows:', await d.$$eval('tbody tr', r => r.length));
  await d.fill('#q-rotations', 'cfo'); log('after search cfo:', await d.$$eval('tbody tr', r => r.length));
  await d.fill('#q-rotations', '');
  await d.click('th[data-sort="rotations:accountName"]'); log('sorted first:', await d.$eval('tbody tr td', t => t.textContent));
  await d.selectOption('[data-change=me]', 'p-lea');
  await nav(d, 'requests');
  log('pending requests:', await d.$$eval('tbody tr', r => r.length));
  await nav(d, 'approvals'); const mineN = await d.$$eval('.req', r => r.length); log('waiting for Lea:', mineN, '|', await d.$eval('.page-title', e => e.textContent));
  await d.click('.req [data-action=open]'); await d.waitForTimeout(250);
  const canApprove = await d.$('#drawer [data-action=decide][data-decision=approved]');
  log('drawer has approve button:', !!canApprove);
  // the decision is written after the moment in which it can be taken back (5 s)
  if (canApprove) { await canApprove.click(); await d.waitForTimeout(5400); log('after approve, recorded:', await d.$eval('#drawer', e => /Approved here|approvals/.test(e.innerText)), '| left in the queue:', await d.$$eval('.req', r => r.length)); }
  await d.fill('#noteText', 'Checked with requester'); await d.click('[data-action=addNote]'); await d.waitForTimeout(150);
  log('drawer notes:', await d.$eval('#drawer', e => (e.innerText.match(/Notes \((\d+)\)/) || [])[1]));
  await d.screenshot({ path: 'a-drawer.png' });
  await d.click('[data-action=closeDrawer]');
  await nav(d, 'accounts'); log('accounts:', await d.$$eval('tbody tr', r => r.length));
  await nav(d, 'settings'); await d.screenshot({ path: 'a-settings.png', fullPage: true });
  await nav(d, 'activity'); log('activity rows:', await d.$$eval('tbody tr', r => r.length));
  // Lea must not approve a request she cannot (Rotation type, not her role)
  // ---- U1: the Send button follows the item's pinned approval mode, not the global setting; U3: empty grant fields
  await nav(d, 'requests'); await d.check('[data-change=showAll]');
  const approvedRow = await d.$('tbody tr:has-text("Approved here")'); must(approvedRow, 'U1: a request approved here exists');
  await nav(d, 'settings'); await d.selectOption('#s-mode', 'flow'); await d.click('[data-action=saveSettings]'); await d.waitForTimeout(200);
  await nav(d, 'requests'); await d.waitForTimeout(100);
  await d.click('tbody tr:has-text("Approved here")'); await d.waitForTimeout(200);
  must(!(await d.$('[data-action=sendApproval]')), 'U1: no Send to approvers on an approved request, even with the global mode on flow');
  await d.click('[data-action=closeDrawer]');
  // U2: REQ-4109 was sent to the flow: "who could approve" gives that reason, not "may decide"
  await nav(d, 'settings'); await d.click('[data-action=settingsTab][data-sub=workflows]');
  await d.selectOption('#wf-who', { label: (await d.$$eval('#wf-who option', o => o.map(x => x.textContent).find(t => t.startsWith('REQ-4109')))) }); await d.waitForTimeout(150);
  const who4109 = await d.$eval('#wf-who-out', e => e.innerText);
  must(/already sent to approvers/.test(who4109) && !/may decide/.test(who4109), 'U2: sent-to-flow reason: ' + who4109);
  await nav(d, 'settings'); await d.click('[data-action=settingsTab][data-sub=general]');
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
    await nav(d, 'import');
    await d.setInputFiles('#fileIn', { name: 'global-export.csv', mimeType: 'text/csv', buffer: csv }); await d.waitForTimeout(400);
    await d.fill('[data-wiz=newName]', 'Global export');
    must(/3 records will be imported/.test(await d.$eval('#modal', m => m.innerText)), 'row filter: no filter keeps all 3 rows');
    await d.click('[data-action=rfAdd]'); await d.waitForTimeout(100);
    await d.selectOption('[data-rf=column]', 'Team'); await d.waitForTimeout(100);
    await d.fill('[data-rf=value]', 'Social'); await d.press('[data-rf=value]', 'Tab'); await d.waitForTimeout(150);
    let mt = await d.$eval('#modal', m => m.innerText);
    must(/2 rows kept, 1 filtered out/.test(mt), 'row filter preview: ' + mt.slice(-400));
    await d.click('[data-action=wizCommit]'); await d.waitForTimeout(400);
    await nav(d, 'rotations'); await d.fill('#q-rotations', 'teamx_');
    must((await d.$$eval('tbody tr', r => r.length)) === 2, 'row filter: the Rotations tab shows 2 rows');
    { const hs = await d.$$eval('thead th', t => t.map(x => x.innerText.replace(/[▲▼]/g, '').trim())), si = hs.indexOf('Safe');
      must((await d.$$eval('tbody tr', (r, i) => r.map(x => { const p = x.cells[i].querySelector('.pill'); return p ? p.innerText : ''; }), si)).every(t => t === 'No safe'), 'rotations: an empty Safe shows a No safe pill'); }
    await d.fill('#q-rotations', '');
    await nav(d, 'import');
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
  // ---- rotation reminders in the tool (plan 5, stage 1): Safe column and filter, settings, hold banner ----
  {
    const g = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(g, 'demo-reminders');
    await g.goto('file://' + APP + '#golden'); await g.click('[data-action=demo]'); await g.waitForTimeout(300);
    const csv = Buffer.from('Account;Platform;Last rotated;Safe\nsafeacc_one;Portal;2026-11-01;SAFE-ALPHA\nsafeacc_two;Portal;2026-11-02;SAFE-ALPHA\nsafeacc_three;Portal;2026-11-03;SAFE-BETA\n');
    await nav(g, 'import');
    await g.setInputFiles('#fileIn', { name: 'safes.csv', mimeType: 'text/csv', buffer: csv }); await g.waitForTimeout(400);
    await g.fill('[data-wiz=newName]', 'Safe export');
    await g.click('[data-action=wizCommit]'); await g.waitForTimeout(400);
    await nav(g, 'rotations'); await g.fill('#q-rotations', 'safeacc_');
    const heads = await g.$$eval('thead th', t => t.map(x => x.innerText.replace(/[▲▼]/g, '').trim()));
    must(heads.includes('Safe') && heads.includes('Last reminded'), 'rotations: Safe and Last reminded columns: ' + heads.join('|'));
    must((await g.$$eval('tbody tr', r => r.length)) === 3, 'rotations: three safe rows');
    const si = heads.indexOf('Safe'), li = heads.indexOf('Last reminded');
    must((await g.$$eval('tbody tr', (r, i) => r.map(x => x.cells[i].innerText), si)).includes('SAFE-ALPHA'), 'rotations: Safe shows its value');
    must((await g.$$eval('tbody tr', (r, i) => r.map(x => x.cells[i].innerText), li)).every(t => t === '—'), 'rotations: Last reminded is a dash before any reminder');
    await g.selectOption('#f-rotations-safe', 'SAFE-ALPHA');
    must((await g.$$eval('tbody tr', r => r.length)) === 2, 'rotations: the Safe filter narrows the table');
    must(!/NaN|undefined|null/.test(await g.$eval('main', m => m.innerText)), 'rotations: no NaN/undefined/null');
    const [dl] = await Promise.all([g.waitForEvent('download'), g.click('[data-action=csv][data-tab=rotations]')]);
    const csvOut = fs.readFileSync(await dl.path(), 'utf8');
    must(/Safe/.test(csvOut.split('\n')[0]) && /Last reminded/.test(csvOut.split('\n')[0]) && /SAFE-BETA/.test(csvOut), 'rotations: the CSV export has Safe and Last reminded');
    // settings are saved through settings_set
    await nav(g, 'settings');
    const rc = await g.$eval('#view', v => { const c = [...v.querySelectorAll('.card')].find(x => /Rotation reminders/.test(x.querySelector('h2').innerText)); return c ? c.innerText : null; });
    must(rc && /Remind from \(days before due\)/.test(rc) && /Hold reminders when an import is older than \(days\)/.test(rc) && /Team mailbox/.test(rc) && /Recipients/.test(rc) && /Team mailbox only/.test(rc) && /Per person \(team mailbox in CC\)/.test(rc) && /Send all reminders to \(test\)/.test(rc), 'settings: Rotation reminders card: ' + rc);
    must((await g.$eval('[data-setting=reminderLeadDays]', e => e.value)) === '30' && (await g.$eval('[data-setting=reminderMaxImportAgeDays]', e => e.value)) === '14', 'settings: defaults 30 and 14');
    await g.fill('[data-setting=reminderTeamMailbox]', 'team@example.com'); await g.fill('[data-setting=reminderLeadDays]', '21');
    await g.click('[data-action=saveSettings]'); await g.waitForTimeout(300);
    const dg = await g.evaluate(() => window.__aa.buildDigest().rotationReminders);
    must(JSON.stringify(dg.teamMailbox) === '["team@example.com"]' && dg.leadDays === 21, 'settings: the digest carries the saved values: ' + JSON.stringify(dg.teamMailbox) + ' ' + dg.leadDays);
    await g.fill('[data-setting=reminderTeamMailbox]', ''); await g.click('[data-action=saveSettings]'); await g.waitForTimeout(300);
    must((await g.evaluate(() => window.__aa.buildDigest().rotationReminders.teamMailbox)).length === 0, 'settings: an empty mailbox clears the setting');
    // test switch: refuses a malformed address, redirects once saved, banner on the home screen
    await g.fill('[data-setting=reminderTestRecipient]', 'michael@'); await g.click('[data-action=saveSettings]'); await g.waitForTimeout(300);
    must(/Enter one valid e-mail address, or leave it empty/.test(await g.evaluate(() => document.body.innerText)), 'settings: a malformed test address is refused');
    must(!(await g.evaluate(() => window.__aa.buildDigest().rotationReminders.test)), 'settings: nothing saved for a malformed test address');
    await g.selectOption('[data-setting=reminderRecipients]', 'person'); await g.fill('[data-setting=reminderTestRecipient]', 'me@example.com'); await g.click('[data-action=saveSettings]'); await g.waitForTimeout(300);
    const tg = await g.evaluate(() => window.__aa.buildDigest().rotationReminders);
    must(tg.mode === 'person' && tg.test && tg.testRecipient === 'me@example.com' && tg.groups.length > 0 && tg.groups.every(x => x.kind === 'test' && x.to.length === 1 && x.to[0] === 'me@example.com' && x.cc.length === 0), 'settings: test switch redirects every group');
    await g.selectOption('[data-change=me]', { label: 'Anna Keller' }); await nav(g, 'home');
    must(/Reminders go to me@example.com only \(test\)/.test(await g.$eval('main', m => m.innerText)), 'banner: test address shown on the home screen of an admin');
    await nav(g, 'settings');
    await g.selectOption('[data-setting=reminderRecipients]', 'team'); await g.fill('[data-setting=reminderTestRecipient]', ''); await g.click('[data-action=saveSettings]'); await g.waitForTimeout(300);
    must(!(await g.evaluate(() => window.__aa.buildDigest().rotationReminders.test)), 'settings: an empty test address switches the test off');
    // hold banner: not on a fresh import, shown once the export is older than the limit
    // the warning sits on the home screen of those who look after the team's data (admins, Importers)
    await g.selectOption('[data-change=me]', { label: 'Anna Keller' });
    await nav(g, 'home');
    must(!/Rotation reminders are on hold/.test(await g.$eval('main', m => m.innerText)), 'banner: not shown with a fresh import');
    await g.evaluate(() => { window.__aa.data.imports.forEach(i => { if (i.kind === 'rotation') i.importedAt = new Date(Date.now() - 20 * 864e5).toISOString(); }); window.__aa.derive(); });
    await nav(g, 'home');
    const bn = await g.$eval('main', m => m.innerText);
    must(/Rotation reminders are on hold: import a fresh export \(.*Credential vault export.*\)/.test(bn), 'banner: shown with a 20-day-old import: ' + bn.slice(0, 300));
    must(await g.$('main .banner.warn'), 'banner: it is a .banner.warn');
    must(!/NaN|undefined|null/.test(bn), 'banner: no NaN/undefined/null');
    await g.selectOption('[data-change=me]', { label: 'Lea Brunner' }); await nav(g, 'home');
    must(!/Rotation reminders are on hold/.test(await g.$eval('main', m => m.innerText)), 'banner: an approver without Admin or Importer does not see it');
    await g.close();
  }
  // ---- stage 1 end to end with the sample: filter, import, team mailbox, digest (plan 5) ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-stage1');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    await nav(e, 'import');
    // the same file with the notes Power BI adds: shown in the wizard, never counted as rows
    const noted = require('fs').readFileSync(S + 'sample-vault-rotations.csv', 'utf8').trimEnd() + '\n"Applied filters:\nTeam is Social Media"\n"Some data may have been omitted."\n';
    await e.setInputFiles('#fileIn', { name: 'noted.csv', mimeType: 'text/csv', buffer: Buffer.from(noted) }); await e.waitForTimeout(500);
    const nt = await e.$eval('#modal', m => m.innerText);
    must(/This export is incomplete/.test(nt) && /Filters set in the report: Team is Social Media/.test(nt) && /15 rows found/.test(nt), 'export notes: shown and not counted: ' + nt.slice(0, 400));
    await e.click('[data-action=wizCancel]'); await e.waitForTimeout(200);
    await e.setInputFiles('#fileIn', S + 'sample-vault-rotations.csv'); await e.waitForTimeout(500);
    must(!/This export is incomplete|Filters set in the report/.test(await e.$eval('#modal', m => m.innerText)), 'export notes: nothing shown without notes');
    await e.fill('[data-wiz=newName]', 'Vault export');
    const map = { account: 'USERNAME', platform: 'ADDRESS', safe: 'SAFE', lastRotated: 'LASTMODIFIEDDATE', nextDue: 'RotationTargetDate', status: 'RotationComplianceStatus', sourceRef: 'NAME (Click to open in CyberArk)' };
    for (const [k, h] of Object.entries(map)) { await e.selectOption('[data-map=' + k + ']', h); }
    for (const [col, op, val] of [['Team', 'equals', 'Social Media'], ['SAFE', 'prefix', 'SM-'], ['Deleted', 'is-false', '']]) {
      await e.click('[data-action=rfAdd]'); await e.waitForTimeout(100);
      const i = (await e.$$('[data-rf=column]')).length - 1;
      await e.selectOption('[data-rf=column][data-i="' + i + '"]', col); await e.waitForTimeout(100);
      await e.selectOption('[data-rf=op][data-i="' + i + '"]', op); await e.waitForTimeout(100);
      if (val) { await e.fill('[data-rf=value][data-i="' + i + '"]', val); await e.press('[data-rf=value][data-i="' + i + '"]', 'Tab'); await e.waitForTimeout(100); }
    }
    const mt = await e.$eval('#modal', m => m.innerText);
    must(/9 rows kept, 5 filtered out/.test(mt), 'stage 1: the filter preview: ' + mt.slice(-500));
    await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    await nav(e, 'settings');
    await e.fill('[data-setting=reminderTeamMailbox]', 'social-team@example.com');
    await e.click('[data-action=saveSettings]'); await e.waitForTimeout(300);
    const rr = await e.evaluate(() => window.__aa.buildDigest().rotationReminders);
    const smGroups = rr.groups.filter(g => g.safe && /^SM-/.test(g.safe));
    must(JSON.stringify(smGroups.map(g => g.safe)) === '["SM-101-a","SM-101-b","SM-102-a","SM-103-a"]', 'stage 1: groups in safe order: ' + JSON.stringify(smGroups.map(g => g.safe)));
    must(!rr.groups.some(g => g.safe && !/^SM-/.test(g.safe)), 'stage 1: no non-SM safe in the digest: ' + JSON.stringify(rr.groups.map(g => g.safe)));
    const sample = rr.accounts.filter(a => a.safe);
    must(sample.length === 9, 'stage 1: nine SM accounts: ' + sample.length);
    must(!sample.some(a => a.account === 'demo.region.old'), 'stage 1: the deleted row is absent');
    must(!sample.some(a => /demo\.(web|srv|tools)\./.test(a.account)), 'stage 1: other teams and non-social safes are absent');
    must(sample.every(a => a.nextDue && typeof a.daysLeft === 'number' && a.status), 'stage 1: every account has due date, days left and status');
    must(sample.find(a => a.account === 'demo.brand.global').status === 'Rotation Expired' && sample.find(a => a.account === 'demo.brand.visuals').status === 'Not Expiring Yet', 'stage 1: CyberArk status passes through as is');
    must(JSON.stringify(rr.teamMailbox) === '["social-team@example.com"]', 'stage 1: teamMailbox is set: ' + JSON.stringify(rr.teamMailbox));
    must(rr.mode === 'team', 'stage 1: mode is team');
    const imp = await e.evaluate(() => window.__aa.data.imports.filter(i => i.sourceName === 'Vault export').map(i => i.importedAt));
    must(imp.length === 1, 'stage 1: one import of the sample');
    const exp = new Date(new Date(imp[0]).getTime() + 14 * 864e5).toISOString().slice(0, 10);
    const feed = rr.feedingSources.find(x => x.name === 'Vault export');
    must(feed && feed.freshUntil === exp, 'stage 1: the source freshUntil is the import date + 14 days: ' + (feed && feed.freshUntil) + ' vs ' + exp);
    must(rr.freshUntil && rr.freshUntil <= exp, 'stage 1: digest freshUntil is the oldest source freshUntil (at most ' + exp + '): ' + rr.freshUntil);
    await e.close();
  }
  // ---- recipient list import (reminder recipients) ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-recipients');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    await nav(e, 'import');
    await e.setInputFiles('#fileIn', S + 'sample-reminder-recipients.csv'); await e.waitForTimeout(500);
    await e.fill('[data-wiz=newName]', 'Recipient list');
    await e.selectOption('[data-wiz=kind]', 'recipient'); await e.waitForTimeout(200);
    const maps = await e.$$eval('#modal [data-map]', xs => Object.fromEntries(xs.map(s => [s.dataset.map, s.value])));
    must(maps.email === 'E-mail' && maps.account === 'Account' && maps.safe === 'Safe' && maps.person === 'Person' && maps.role === 'Role' && maps.sourceRef === 'Name', 'recipients: auto-mapping: ' + JSON.stringify(maps));
    const mt = await e.$eval('#modal', m => m.innerText);
    must(/8 records will be imported/.test(mt) && !/rows skipped/.test(mt) && /2 rows without an e-mail address: used only if the person names a recipient group/.test(mt), 'recipients: preview reports 8 records, none skipped, 2 without an e-mail: ' + mt.slice(-500));
    await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    must(/Recipient list/.test(await e.$eval('main', m => m.innerText)), 'recipients: the source is on the Import tab');
    const imp = await e.evaluate(() => window.__aa.data.imports.filter(i => i.sourceName === 'Recipient list').map(i => ({ kind: i.kind, n: i.records.length })));
    must(JSON.stringify(imp) === '[{"kind":"recipient","n":8}]', 'recipients: one import of eight rows: ' + JSON.stringify(imp));
    await e.close();
  }
  // ---- people directory (HR export): sample import, then 100,000 rows stay usable ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-directory');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    await nav(e, 'import');
    await e.setInputFiles('#fileIn', S + 'sample-directory.csv'); await e.waitForTimeout(500);
    await e.fill('[data-wiz=newName]', 'HR directory');
    await e.selectOption('[data-wiz=kind]', 'directory'); await e.waitForTimeout(200);
    const maps = await e.$$eval('#modal [data-map]', xs => Object.fromEntries(xs.map(s => [s.dataset.map, s.value])));
    must(JSON.stringify(maps) === JSON.stringify({ gpn: 'GPN', name: 'Name', email: 'E-mail', lineManagerGpn: 'Line manager GPN', lineManagerName: 'Line manager', rank: 'Rank', division: 'Division' }), 'directory: auto-mapping of the generator header: ' + JSON.stringify(maps));
    must(/6 records will be imported/.test(await e.$eval('#modal', m => m.innerText)), 'directory: preview reports six records');
    await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    const src = await e.evaluate(() => window.__aa.data.events.filter(x => x.type === 'source_upsert' && x.payload.kind === 'directory').map(x => ({ kind: x.payload.kind, stale: x.payload.staleAfterDays })));
    must(JSON.stringify(src) === '[{"kind":"directory","stale":45}]', 'directory: a new directory source goes stale after 45 days: ' + JSON.stringify(src));
    const people = await e.evaluate(() => window.__aa.view().people.map(p => p.gpnKey + ':' + p.lineManagerGpn));
    must(people.length === 6 && people.includes('41000001:41000100'), 'directory: six people in the view: ' + JSON.stringify(people));
    // the recipient rule: vault + directory samples, rule = Last modifier, coverage line shows rule hits
    await nav(e, 'import');
    await e.setInputFiles('#fileIn', S + 'sample-vault-rotations.csv'); await e.waitForTimeout(500);
    await e.fill('[data-wiz=newName]', 'Vault export');
    for (const [k, h] of Object.entries({ account: 'USERNAME', platform: 'ADDRESS', safe: 'SAFE', lastRotated: 'LASTMODIFIEDDATE', nextDue: 'RotationTargetDate', status: 'RotationComplianceStatus', sourceRef: 'NAME (Click to open in CyberArk)', lastModifiedBy: 'LASTMODIFIEDBY' })) await e.selectOption('[data-map=' + k + ']', h);
    await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    await nav(e, 'settings');
    await e.selectOption('[data-setting=reminderRule]', 'modifier'); await e.click('[data-action=saveSettings]'); await e.waitForTimeout(300);
    await nav(e, 'rotations');
    const covTxt = await e.$eval('#coverage', x => x.innerText);
    const covM = /Person found for \d+ of \d+ accounts \(\d+ by hand, \d+ list, (\d+) rule\) · \d+ go to the team mailbox/.exec(covTxt);
    must(covM && +covM[1] > 0, 'rule: the coverage line shows a rule count above zero: ' + covTxt);
    await e.close();
  }
  // ---- reminder recipients: column in the Rotations list, picker in the account panel ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-picker');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    const imp = async (file, name, kind, map) => {
      await nav(e, 'import'); await e.setInputFiles('#fileIn', S + file); await e.waitForTimeout(500);
      await e.fill('[data-wiz=newName]', name);
      if (kind) { await e.selectOption('[data-wiz=kind]', kind); await e.waitForTimeout(200); }
      for (const [k, h] of Object.entries(map || {})) await e.selectOption('[data-map=' + k + ']', h);
      await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    };
    await imp('sample-vault-rotations.csv', 'Vault export', null, { account: 'USERNAME', platform: 'ADDRESS', safe: 'SAFE', lastRotated: 'LASTMODIFIEDDATE', nextDue: 'RotationTargetDate', status: 'RotationComplianceStatus', sourceRef: 'NAME (Click to open in CyberArk)', lastModifiedBy: 'LASTMODIFIEDBY' });
    await imp('sample-reminder-recipients.csv', 'Recipient list', 'recipient');
    await imp('sample-directory.csv', 'HR directory', 'directory');
    await nav(e, 'rotations');
    const rowOf = acct => `tbody tr:has(td b:text-is("${acct}"))`;
    const col = await e.$$eval('thead th', ths => ths.map(t => t.innerText.trim()));
    const ci = col.indexOf('Reminder to');
    must(ci > 0 && col[ci - 1] === 'Next due', 'picker: the column Reminder to follows Next due: ' + col.join('|'));
    must((await e.$eval('thead th:nth-child(' + (ci + 1) + ')', t => t.title)) === 'What per-person mode would send', 'picker: team-mode header title');
    const cell = async acct => e.$eval(rowOf(acct), (r, i) => r.cells[i].innerHTML, ci);
    must(/class="av" title="Lena Brandt &lt;lena.brandt@example.com&gt;">LB</.test(await cell('demo.brand.global')), 'picker: initials for a list account: ' + await cell('demo.brand.global'));
    must(!/✎/.test(await cell('demo.brand.global')), 'picker: no pencil before a hand set');
    await e.click(rowOf('demo.brand.global')); await e.waitForTimeout(250);
    must(/from list Recipient list, imported/.test(await e.$eval('#drawer', d => d.innerText)), 'picker: source line says from list');
    await e.fill('#rcpt-input', 'jo');
    const sg = await e.$eval('#rcpt-suggest', d => d.innerText);
    must(/Jonas Frei/.test(sg) && /Analyst · Group Functions/.test(sg), 'picker: suggestion shows rank and division: ' + sg);
    await e.click('#rcpt-suggest [data-action=rcptPick]:has-text("Jonas Frei")'); await e.waitForTimeout(300);
    must(/Recipients saved/.test(await e.$eval('#toast', t => t.textContent)), 'picker: toast Recipients saved');
    const chips = async () => e.$$eval('#drawer .field:not(.ro) .chip', cs => cs.map(c => c.innerText.replace(/×/, '').trim().split('\n').pop()));
    must(JSON.stringify(await chips()) === '["Lena Brandt","Jonas Frei"]', 'picker: both chips: ' + JSON.stringify(await chips()));
    must((await e.$eval('#rcpt-input', i => i.value)) === '' && !(await e.$('#rcpt-suggest .suggest')), 'picker: after a pick the input is empty and no suggestion list is open');
    must(/set by hand by/.test(await e.$eval('#drawer', d => d.innerText)), 'picker: the hand source line');
    must(/✎/.test(await cell('demo.brand.global')), 'picker: the column shows the pencil after a hand set');
    must(/Copy \(CC\)/.test(await e.$eval('#drawer', d => d.innerText)) && !!(await e.$('#drawer .field.ro')), 'picker: Copy (CC) renders');
    await e.fill('#rcpt-input', 'nobody@example.org'); must(/Use “nobody@example\.org”/.test(await e.$eval('#rcpt-suggest', d => d.innerText)), 'picker: offers Use address for a full unknown e-mail');
    await e.fill('#rcpt-input', ''); await e.focus('#rcpt-input'); await e.keyboard.press('Backspace'); await e.waitForTimeout(300);
    must(JSON.stringify(await chips()) === '["Lena Brandt"]', 'picker: Backspace on an empty input removes the last chip: ' + JSON.stringify(await chips()));
    await e.click('[data-action=rcptReset]'); await e.waitForTimeout(300);
    const back = await e.$eval('#drawer', d => d.innerText);
    must(/from list Recipient list/.test(back) && !/set by hand/.test(back) && /Lena Brandt/.test(back), 'picker: Back to list restores the list chips');
    must(!/✎/.test(await cell('demo.brand.global')), 'picker: no pencil after Back to list');
    await e.close();
  }
  // ---- recipient groups: build in Settings, pick on an account, refuse removal while in use ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-groups');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    const imp = async (file, name, kind, map) => {
      await nav(e, 'import'); await e.setInputFiles('#fileIn', S + file); await e.waitForTimeout(500);
      await e.fill('[data-wiz=newName]', name);
      if (kind) { await e.selectOption('[data-wiz=kind]', kind); await e.waitForTimeout(200); }
      for (const [k, h] of Object.entries(map || {})) await e.selectOption('[data-map=' + k + ']', h);
      await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    };
    await imp('sample-vault-rotations.csv', 'Vault export', null, { account: 'USERNAME', platform: 'ADDRESS', safe: 'SAFE', lastRotated: 'LASTMODIFIEDDATE', nextDue: 'RotationTargetDate', status: 'RotationComplianceStatus', sourceRef: 'NAME (Click to open in CyberArk)', lastModifiedBy: 'LASTMODIFIEDBY' });
    await imp('sample-reminder-recipients.csv', 'Recipient list', 'recipient');
    await imp('sample-directory.csv', 'HR directory', 'directory');
    await nav(e, 'settings');
    must(/Recipient groups/.test(await e.$eval('main', m => m.innerText)) && /No groups yet/.test(await e.$eval('main', m => m.innerText)), 'groups: the card is in Settings, empty');
    await e.click('[data-action=editGroup]:has-text("New group")'); await e.waitForTimeout(200);
    await e.fill('#gr-n', 'Team Brand Channels');
    await e.fill('#gr-d', 'Brand accounts');
    await e.fill('#grp-input', 'jo');
    must(!/👥/.test(await e.$eval('#grp-suggest', d => d.innerText)), 'groups: the group editor offers people only');
    await e.click('#grp-suggest [data-action=grpPick]:has-text("Jonas Frei")'); await e.waitForTimeout(150);
    await e.fill('#grp-input', 'lena'); await e.keyboard.press('Enter'); await e.waitForTimeout(150);
    must((await e.$$eval('#grp-chips .chip', cs => cs.length)) === 2, 'groups: two member chips');
    await e.click('[data-action=saveGroup]'); await e.waitForTimeout(300);
    const card = await e.$eval('main', m => m.innerText);
    must(/Team Brand Channels/.test(card) && /2 members/.test(card) && /used by 0 accounts/.test(card), 'groups: the card lists the group: ' + card.slice(card.indexOf('Recipient groups'), card.indexOf('Recipient groups') + 300));
    must(!/not in the HR directory any more/.test(card), 'groups: nobody has left');
    must(await e.$eval('[data-action=removeGroup]', b => !b.disabled), 'groups: Remove is enabled while unused');
    // pick it on an account
    await nav(e, 'rotations');
    await e.click('tbody tr:has(td b:text-is("demo.brand.global"))'); await e.waitForTimeout(250);
    await e.fill('#rcpt-input', 'team brand');
    const sg = await e.$eval('#rcpt-suggest', d => d.innerText);
    must(/GROUPS/i.test(sg) && /Team Brand Channels/.test(sg) && /2 members/.test(sg), 'groups: the account picker lists the group: ' + sg);
    await e.click('#rcpt-suggest [data-action=rcptPick]:has-text("Team Brand Channels")'); await e.waitForTimeout(300);
    const chip = await e.$eval('#drawer .field:not(.ro) .chip.grp', c => ({ t: c.innerText.replace(/×/, '').trim(), title: c.title }));
    must(/👥 Team Brand Channels · 2/.test(chip.t) && /Jonas Frei/.test(chip.title) && /Lena Brandt/.test(chip.title), 'groups: group chip with members on hover: ' + JSON.stringify(chip));
    // a group reached through a list row stays a group on the first edit (clips: the safe-level row names it; the typo row Ben Kunz does not shadow it)
    await nav(e, 'rotations');
    await e.click('tbody tr:has(td b:text-is("demo.brand.clips"))'); await e.waitForTimeout(250);
    must(/from list/.test(await e.$eval('#drawer', d => d.innerText)) && !!(await e.$('#drawer .field:not(.ro) .chip.grp')), 'groups: clips resolves to the group through the safe row: ' + await e.$eval('#drawer', d => d.innerText.slice(0, 600)));
    await e.fill('#rcpt-input', 'mia'); await e.click('#rcpt-suggest [data-action=rcptPick]:has-text("Mia")'); await e.waitForTimeout(300);
    const lto = await e.evaluate(() => window.__aa.data.events.filter(x => x.type === 'recipients_set').pop().payload.to);
    must(lto.length === 2 && lto[0].group === 'team-brand-channels' && lto[1].email, 'groups: a list-sourced group stays a group entry on the first edit: ' + JSON.stringify(lto));
    await e.click('[data-action=rcptReset]'); await e.waitForTimeout(300);
    await e.click('tbody tr:has(td b:text-is("demo.brand.global"))'); await e.waitForTimeout(250);
    // an edit keeps the group: add a person next to it
    await e.fill('#rcpt-input', 'mia'); await e.click('#rcpt-suggest [data-action=rcptPick]:has-text("Mia")'); await e.waitForTimeout(300);
    const to = await e.evaluate(() => { const ev = window.__aa.data.events.filter(x => x.type === 'recipients_set').pop(); return ev.payload.to; });
    must(to.length === 3 && to[0].email && to[1].group === 'team-brand-channels' && to[2].email, 'groups: the list started the edit (Lena); adding a person keeps the hand-set group as an entry, not flattened: ' + JSON.stringify(to));
    await e.click('#drawer .chip:has-text("Mia") .x'); await e.waitForTimeout(300);
    const to2 = await e.evaluate(() => window.__aa.data.events.filter(x => x.type === 'recipients_set').pop().payload.to);
    must(to2.length === 2 && to2[1].group === 'team-brand-channels', 'groups: removing a person from a hand-set list keeps the group: ' + JSON.stringify(to2));
    await e.click('#drawer .chip.grp .x'); await e.waitForTimeout(300);
    const to3 = await e.evaluate(() => window.__aa.data.events.filter(x => x.type === 'recipients_set').pop().payload.to);
    must(to3.length === 1 && to3[0].email, 'groups: removing the group chip removes only that entry: ' + JSON.stringify(to3));
    await e.fill('#rcpt-input', 'team brand'); await e.click('#rcpt-suggest [data-action=rcptPick]:has-text("Team Brand Channels")'); await e.waitForTimeout(300);
    // the group is in use: Remove is disabled with a tooltip
    await nav(e, 'settings');
    const rm = await e.$eval('[data-action=removeGroup]', b => ({ off: b.disabled, tip: b.parentElement.title }));
    must(rm.off && rm.tip === 'Used by 1 account', 'groups: Remove disabled while in use: ' + JSON.stringify(rm));
    must(/used by 1 account/.test(await e.$eval('main', m => m.innerText)), 'groups: the card counts the use');
    // reset the account, then remove the group
    await nav(e, 'rotations');
    await e.click('tbody tr:has(td b:text-is("demo.brand.global"))'); await e.waitForTimeout(250);
    await e.click('[data-action=rcptReset]'); await e.waitForTimeout(300);
    await nav(e, 'settings');
    await e.click('[data-action=removeGroup]'); await e.waitForTimeout(300);
    must(/No groups yet/.test(await e.$eval('main', m => m.innerText)), 'groups: the group is gone after the reset');
    must(await e.evaluate(() => window.__aa.data.events.some(x => x.type === 'group_remove')), 'groups: group_remove written');
    await e.close();
  }
  // ---- per-person mode end to end: three samples, rule Last modifier, test switch on and off ----
  {
    const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-person-e2e');
    await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
    const imp = async (file, name, kind, map) => {
      await nav(e, 'import'); await e.setInputFiles('#fileIn', S + file); await e.waitForTimeout(500);
      await e.fill('[data-wiz=newName]', name);
      if (kind) { await e.selectOption('[data-wiz=kind]', kind); await e.waitForTimeout(200); }
      for (const [k, h] of Object.entries(map || {})) await e.selectOption('[data-map=' + k + ']', h);
      await e.click('[data-action=wizCommit]'); await e.waitForTimeout(500);
    };
    await imp('sample-vault-rotations.csv', 'Vault export', null, { account: 'USERNAME', platform: 'ADDRESS', safe: 'SAFE', lastRotated: 'LASTMODIFIEDDATE', nextDue: 'RotationTargetDate', status: 'RotationComplianceStatus', sourceRef: 'NAME (Click to open in CyberArk)', lastModifiedBy: 'LASTMODIFIEDBY' });
    await imp('sample-reminder-recipients.csv', 'Recipient list', 'recipient');
    await imp('sample-directory.csv', 'HR directory', 'directory');
    await nav(e, 'settings');
    await e.fill('[data-setting=reminderTeamMailbox]', 'social-team@example.com');
    await e.selectOption('[data-setting=reminderRecipients]', 'person');
    await e.selectOption('[data-setting=reminderRule]', 'modifier');
    await e.fill('[data-setting=reminderTestRecipient]', 'me@example.com');
    await e.click('[data-action=saveSettings]'); await e.waitForTimeout(300);
    // the digest is built by the function the folder store writes to state/digest.json
    const dig = () => e.evaluate(() => JSON.parse(JSON.stringify(window.__aa.buildDigest().rotationReminders)));
    const dated = await e.evaluate(() => window.__aa.view().rotations.filter(r => r.due).length);
    let rr = await dig();
    must(rr.mode === 'person' && rr.test === true && rr.testRecipient === 'me@example.com', 'person e2e: test digest: ' + JSON.stringify([rr.mode, rr.test, rr.testRecipient]));
    must(rr.groups.length > 1 && rr.groups.every(g => g.to.length === 1 && g.to[0] === 'me@example.com' && g.cc.length === 0 && g.kind === 'test'), 'person e2e: every group goes to the test address only: ' + JSON.stringify(rr.groups.map(g => [g.key, g.to, g.cc, g.kind])));
    const keys = rr.groups.map(g => g.key), people = keys.filter(k => k !== '__none__');
    must(new Set(keys).size === keys.length && keys[keys.length - 1] === '__none__' && JSON.stringify(people) === JSON.stringify([...people].sort()), 'person e2e: one group per person, sorted, no-recipient last: ' + keys.join(','));
    must(people.length >= 5 && people.every(k => /^[^@\s]+@example\.com$/.test(k)), 'person e2e: person groups are keyed by e-mail: ' + people.join(','));
    must(rr.groups.every(g => g.wouldGoTo !== undefined) && rr.groups.filter(g => !g.noRecipient).every(g => g.wouldGoTo.startsWith(g.key)), 'person e2e: the real address is kept in wouldGoTo');
    // demo.exec.two (last modified by svc-onboard, no list row, not a GPN) is the no-recipient account
    const none = rr.groups.find(g => g.key === '__none__');
    must(none && none.noRecipient && none.accounts.some(a => a.account === 'demo.exec.two'), 'person e2e: the svc-onboard account is in the no-recipient group: ' + JSON.stringify(none && none.accounts.map(a => a.account)));
    must(!rr.groups.filter(g => !g.noRecipient).some(g => g.accounts.some(a => a.account === 'demo.exec.two')), 'person e2e: and in no person group');
    const c = rr.coverage;
    must(c.accounts === dated && c.byHand + c.byList + c.byRule + c.none === dated, 'person e2e: coverage sums to the dated accounts: ' + JSON.stringify(c) + ' vs ' + dated);
    must(c.byList > 0 && c.byRule > 0 && c.none > 0, 'person e2e: list, rule and none all occur: ' + JSON.stringify(c));
    // clear the test address: the groups go to the real people, the team mailbox in CC, the no-recipient group to the team
    await e.fill('[data-setting=reminderTestRecipient]', '');
    await e.click('[data-action=saveSettings]'); await e.waitForTimeout(300);
    rr = await dig();
    must(rr.test === false && rr.testRecipient === null, 'person e2e: test is off after clearing');
    const real = rr.groups.filter(g => !g.noRecipient);
    must(real.length === people.length && real.every(g => g.to.length === 1 && g.to[0] === g.key && g.kind === 'person' && g.cc.includes('social-team@example.com')), 'person e2e: real people in To, team in CC: ' + JSON.stringify(real.map(g => [g.to, g.cc, g.kind])));
    const none2 = rr.groups.find(g => g.noRecipient);
    must(none2 && JSON.stringify(none2.to) === '["social-team@example.com"]' && none2.kind === 'no-recipient', 'person e2e: no-recipient mail goes to the team mailbox: ' + JSON.stringify(none2 && [none2.to, none2.kind]));
    await e.close();
  }
  {
    const n = 100000, f = path.join(__dirname, 'output', 'directory-100k.csv');   // git-ignored, removed in finally
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const lines = ['GPN,Name,E-mail,Line manager GPN,Line manager,Rank,Division'];
    for (let i = 0; i < n; i++) lines.push(`${String(10000000 + i).padStart(8, '0')},Person ${i},person${i}@example.com,${String(10000000 + (i % 500)).padStart(8, '0')},Manager ${i % 500},Associate,Group Functions`);
    fs.writeFileSync(f, lines.join('\n') + '\n');
    try {
      const e = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(e, 'demo-directory-100k');
      await e.goto('file://' + APP + '#golden'); await e.click('[data-action=demo]'); await e.waitForTimeout(300);
      await nav(e, 'import');
      const t0 = Date.now();
      await e.setInputFiles('#fileIn', f); await e.waitForSelector('[data-wiz=newName]', { timeout: 30000 });
      await e.fill('[data-wiz=newName]', 'HR directory 100k');
      await e.selectOption('[data-wiz=kind]', 'directory');
      await e.waitForFunction(() => /100000 records will be imported/.test(document.querySelector('#modal').innerText), null, { timeout: 30000 });
      await e.click('[data-action=wizCommit]');
      await e.waitForFunction(() => window.__aa.view().people.length === 100000, null, { timeout: 30000 });
      const importMs = Date.now() - t0;
      await e.waitForFunction(() => !document.querySelector('#overlay').classList.contains('open'), null, { timeout: 30000 });
      const t1 = Date.now();
      await nav(e, 'rotations'); await e.waitForSelector('main tbody tr');
      const renderMs = Date.now() - t1;
      log('directory 100k: import ' + importMs + ' ms, Rotations tab ' + renderMs + ' ms');
      must(importMs <= 30000, 'directory 100k: import within 30 s: ' + importMs + ' ms');
      must(renderMs <= 3000, 'directory 100k: Rotations tab within 3 s after the import: ' + renderMs + ' ms');
      must((await e.$$eval('main tbody tr', r => r.length)) > 0, 'directory 100k: Rotations tab shows rows');
      await e.close();
    } finally { fs.rmSync(f, { force: true }); }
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
  log('recognised as:', await a.$eval('#who', e => e.innerText.replace(/\s+/g, ' ')), '| "You are" picker left:', !!(await a.$('[data-change=me]')));
  await nav(a, 'import');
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
  await nav(a, 'home'); await a.screenshot({ path: 'a-folder-home.png', fullPage: true });
  log('folder home:', await a.$eval('.page-title', e => e.textContent), '| nav counts:', (await a.$$eval('nav button', bs => bs.map(b => b.dataset.tab + '=' + ((b.querySelector('.count') || {}).textContent || '0')))).join(','));
  await a.waitForTimeout(2500);
  const files = await a.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared'); const out = []; const walk = async (d, p) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, p + n + '/'); else out.push(p + n); } }; await walk(r, ''); return out; });
  log('files in folder:', files.length, files.filter(f => !f.startsWith('events/')).join(' | '));
  const digest = await a.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('shared'); const f = await (await (await r.getDirectoryHandle('state')).getFileHandle('digest.json')).getFile(); return JSON.parse(await f.text()); });
  log('digest:', Object.entries(digest).map(([k, v]) => k + ':' + (Array.isArray(v) ? v.length : typeof v === 'object' ? 'obj' : v)).join(' '));

  // a person without the admin role sees the recipients of an account, but cannot change them
  await nav(a, 'settings');
  await a.click('[data-action=editPerson]'); await a.fill('#pe-n', 'Bob Keller'); await a.fill('#pe-e', 'bob@example.com'); await a.click('[data-action=savePerson]'); await a.waitForTimeout(300); await stamp();
  // one test browser plays two people: the browser's remembered sign-in decides who sits in front of the tool
  const browserOf = email => a.evaluate(email => { localStorage.setItem('aa_signin', JSON.stringify({ [window.__aa.wsKey()]: { email } })); localStorage.setItem('aa_sent', '{}'); window.__aa.refresh(); }, email);
  await browserOf('bob@example.com');
  await nav(a, 'rotations'); await a.click('tbody tr'); await a.waitForTimeout(250);
  must(/Reminder to/.test(await a.$eval('#drawer', d => d.innerText)), 'non-admin: the drawer shows Reminder to');
  must(!(await a.$('#rcpt-input')) && !(await a.$('#drawer .chip .x')) && !(await a.$('[data-action=rcptReset]')), 'non-admin: no input, no remove cross, no Back to list');
  await a.click('[data-action=closeDrawer]'); await browserOf('anna@example.com');

  // folder mode: an edit stays pending until its stamp arrives; a second edit before that starts from the pending one,
  // so both survive the stamps (account panel and group editor)
  {
    const label = cs => cs.map(c => { const k = c.cloneNode(true); k.querySelectorAll('.av, .x').forEach(x => x.remove()); return k.textContent.trim(); });
    const chips = async () => a.$$eval('#drawer .field:not(.ro) .chip', label);
    const useTyped = async (sel, box, mail) => { await a.fill(sel, mail); await a.waitForSelector(box + ' .sg.hl'); await a.keyboard.press('Enter'); await a.waitForTimeout(300); };
    await nav(a, 'rotations'); await a.click('tbody tr'); await a.waitForTimeout(250);
    await useTyped('#rcpt-input', '#rcpt-suggest', 'folder.one@example.com');
    let dt = await a.$eval('#drawer', d => d.innerText);
    must(/Awaiting confirmation/.test(dt), 'folder picker: the source line says the edit awaits confirmation: ' + dt.slice(dt.indexOf('Reminder to'), dt.indexOf('Reminder to') + 200));
    must(JSON.stringify(await chips()) === '["folder.one@example.com"]', 'folder picker: the pending edit shows its chip: ' + JSON.stringify(await chips()));
    await useTyped('#rcpt-input', '#rcpt-suggest', 'folder.two@example.com');
    must(JSON.stringify(await chips()) === '["folder.one@example.com","folder.two@example.com"]', 'folder picker: the second edit starts from the pending first: ' + JSON.stringify(await chips()));
    await stamp();
    await a.click('[data-action=closeDrawer]'); await a.click('tbody tr'); await a.waitForTimeout(250);
    dt = await a.$eval('#drawer', d => d.innerText);
    must(JSON.stringify(await chips()) === '["folder.one@example.com","folder.two@example.com"]' && /set by hand/.test(dt) && !/Awaiting confirmation/.test(dt.slice(dt.indexOf('Reminder to'), dt.indexOf('Copy (CC)'))), 'folder picker: both edits survive the stamps: ' + JSON.stringify(await chips()));
    await a.click('[data-action=rcptReset]'); await a.waitForTimeout(300); await stamp();
    await a.click('[data-action=closeDrawer]');
    // group editor
    const card = async () => { const t = await a.$eval('main', m => m.innerText); return t.slice(t.indexOf('Recipient groups'), t.indexOf('Recipient groups') + 400); };
    await nav(a, 'settings');
    await a.click('[data-action=editGroup]:has-text("New group")'); await a.waitForTimeout(200);
    await a.fill('#gr-n', 'Folder Team');
    await useTyped('#grp-input', '#grp-suggest', 'member.one@example.com');
    await a.click('[data-action=saveGroup]'); await a.waitForTimeout(300);
    must(/Folder Team/.test(await card()) && /Awaiting confirmation/.test(await card()) && /1 member/.test(await card()), 'folder groups: a new group shows as awaiting confirmation: ' + await card());
    await stamp();
    must(/Folder Team/.test(await card()) && !/Awaiting confirmation/.test(await card()), 'folder groups: confirmed after the stamp: ' + await card());
    await a.click('[data-action=editGroup][data-id=folder-team]'); await a.waitForTimeout(200);
    await useTyped('#grp-input', '#grp-suggest', 'member.two@example.com');
    await a.click('[data-action=saveGroup]'); await a.waitForTimeout(300);
    must(/Awaiting confirmation/.test(await card()) && /2 members/.test(await card()), 'folder groups: the pending edit shows on the card: ' + await card());
    await a.click('[data-action=editGroup][data-id=folder-team]'); await a.waitForTimeout(200);
    const members = await a.$$eval('#grp-chips .chip', label);
    must(JSON.stringify(members) === '["member.one@example.com","member.two@example.com"]', 'folder groups: the second edit starts from the pending first: ' + JSON.stringify(members));
    await useTyped('#grp-input', '#grp-suggest', 'member.three@example.com');
    await a.click('[data-action=saveGroup]'); await a.waitForTimeout(300);
    await stamp();
    must(/3 members/.test(await card()) && !/Awaiting confirmation/.test(await card()), 'folder groups: both edits survive the stamps: ' + await card());
  }

  // second team member in another tab (same "synced" folder)
  const b = await ctx.newPage(); watch(b, 'B');
  // the folder is remembered and the browser still holds the permission: it opens without a click
  await b.goto('http://localhost:8766/'); await b.waitForTimeout(800);
  log('B reopened the folder without a click:', await b.$eval('#hdr', e => /Team folder: shared/.test(e.innerText)), '| as:', await b.$eval('#who', e => e.innerText.replace(/\s+/g, ' ')));
  log('B nav counts:', (await b.$$eval('nav button', bs => bs.map(b => b.dataset.tab + '=' + ((b.querySelector('.count') || {}).textContent || '0')))).join(','));
  // A adds a note; B picks it up on next poll
  await nav(a, 'rotations'); await a.click('tbody tr'); await a.fill('#noteText', 'Rotation booked for Monday'); await a.click('[data-action=addNote]');
  await b.waitForTimeout(16000);
  await nav(b, 'activity');
  log('B activity has note:', await b.$eval('main', m => m.innerText.includes('Rotation booked for Monday')));
  log('ERRORS:', errors.length ? errors : 'none');
  await browser.close(); srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

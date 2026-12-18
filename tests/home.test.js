// The home screen ("Waiting for you") and the sign-in recognition. Assert-based; screenshots go to tests/output.
// Demo part: the queue of the chosen persona, one action row per request, reject with a reason, undo, one status,
// the search, the team block for admins, narrow screens. Folder part (OPFS stands in for the synced folder, the test
// writes the identity stamps): a browser is recognised by the sign-in on its own files, a new browser writes one
// marker event, and after a restart the person is known at once.
const { chromium } = require('playwright');
const { nav, xlsxRows } = require('./nav.js');
const assert = require('assert');
const { stampAll } = require('./fake-stamps.js');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const http = require('http'); const fs = require('fs');
const APP = path.join(ROOT, 'app/access-approvals.html');
const FOLDER = 'hometest', ANNA = 'anna@example.com', LEA = 'lea@example.com';

(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(APP)); }).listen(8771);
  const browser = await chromium.launch(); const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); }); };
  const text = (p, sel) => p.$eval(sel, e => e.innerText);
  const count = (p, sel) => p.$$eval(sel, l => l.length);

  // ================= demo =================
  const d = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(d, 'demo');
  await d.goto('file://' + APP); await d.click('[data-action=demo]');
  // the demo's first persona has requests to decide: the tool opens on her queue, not on a page of numbers
  assert.equal(await d.$eval('nav button.active', e => e.dataset.tab), 'approvals', 'a person with decisions waiting starts on them');
  assert.ok(await d.$eval('[data-change=me]', s => !!s.value), 'the demo starts with a persona');
  assert.equal(await count(d, '.kpi'), 0, 'no KPI tiles: the counts live in the navigation');
  assert.ok(!(await text(d, '#hdr')).includes('NOTHING'), 'no all-caps in the header');

  await d.selectOption('[data-change=me]', 'p-lea');
  assert.equal(await text(d, '.page-title'), '3 requests wait for your decision');
  assert.equal(await d.$eval('nav [data-tab=approvals] .count', e => e.textContent), '3');
  // every card: who and what, why this person, exactly one Approve and one Reject, a way to the details
  for (const card of await d.$$('.req')) {
    assert.equal((await card.$$('[data-action=decide][data-decision=approved]')).length, 1);
    assert.equal((await card.$$('[data-action=rejectStart]')).length, 1);
    assert.equal((await card.$$('[data-action=open]')).length, 1);
    assert.ok((await card.innerText()).includes('You decide as Communications Manager'), 'why this person');
  }
  assert.ok((await text(d, '.req')).includes('New access for Paul Huber'), 'oldest first');
  assert.ok((await text(d, '.req')).includes('Note from Lea Brunner'), 'context from the notes');
  assert.equal(await count(d, '.side .card'), 1, 'Lea is no admin: only her own follow-ups beside the queue');
  assert.ok((await text(d, '.side')).includes('Next: complete it in Access request portal'), 'follow-up names the source tool');
  await d.screenshot({ path: 'h-home-lea.png', fullPage: true });

  // reject: needs a reason; can be taken back before it is written
  await d.click('.req [data-action=rejectStart]');
  assert.equal(await d.evaluate(() => document.activeElement.id), 'rej-home', 'the reason field has the focus');
  await d.click('.req [data-action=decide][data-decision=rejected]');
  assert.ok((await text(d, '#toast')).includes('Say why you reject it first'));
  assert.equal(await count(d, '.acts.done'), 0, 'nothing started without a reason');
  await d.fill('#rej-home', 'Editor is enough for this campaign');
  await d.click('.req [data-action=decide][data-decision=rejected]');
  assert.ok((await text(d, '.acts.done')).includes('Rejected'), 'shown as decided, with Undo');
  await d.screenshot({ path: 'h-undo.png' });
  await d.click('[data-action=undoDecision]');
  assert.equal(await text(d, '.page-title'), '3 requests wait for your decision', 'taken back: nothing saved');
  await d.click('.req [data-action=rejectStart]'); await d.fill('#rej-home', 'Editor is enough for this campaign');
  await d.click('.req [data-action=decide][data-decision=rejected]');
  await d.waitForTimeout(5400);
  assert.equal(await text(d, '.page-title'), '2 requests wait for your decision', 'written after the undo moment');
  assert.ok((await text(d, '.side')).includes('Rejected · New access for Paul Huber'), 'the rejection is a follow-up now');
  assert.ok((await text(d, '.side')).includes('Next: close it in Access request portal'));
  // approve: one click; leaving the page writes it at once
  await d.click('.req [data-action=decide][data-decision=approved]');
  assert.equal(await count(d, '.acts.done'), 1);
  await nav(d, 'requests');
  assert.equal(await d.$eval('nav [data-tab=approvals] .count', e => e.textContent), '1', 'the approval was written when the page was left');
  // one status per request; "waiting for me" exists in one place only (the home screen)
  const heads = await d.$$eval('thead th', t => t.map(x => x.innerText.trim()));
  assert.equal(heads.filter(h => /status/i.test(h)).length, 1, 'one status column: ' + heads);
  assert.ok(!heads.includes('Recorded here') && !heads.includes('Source status'));
  assert.equal(await count(d, '[data-change=mine]'), 0);
  const statuses = await d.$$eval('[data-col=status]', c => c.map(x => x.innerText));
  assert.ok(statuses.includes('Rejected here · still open in the source tool') && statuses.includes('Approved in Teams/Outlook · still open in the source tool'), statuses.join(' | '));
  // the drawer of the rejected request: the reason is on record, no second decision is offered
  await d.click('tbody tr:has-text("REQ-4101")');
  assert.ok((await text(d, '#drawer')).includes('Editor is enough for this campaign'));
  assert.equal(await count(d, '#drawer [data-action=decide]'), 0);
  await d.keyboard.press('Escape');

  // search: Ctrl K, type, Enter
  await d.keyboard.press('Control+k');
  assert.ok(await d.$eval('#palette', e => e.classList.contains('open')));
  await d.keyboard.type('REQ-4103'); await d.keyboard.press('Enter');
  assert.ok(!(await d.$eval('#palette', e => e.classList.contains('open'))));
  assert.ok((await text(d, '#drawer')).includes('REQ-4103'), 'search opens the request');
  assert.equal(await count(d, '#drawer [data-action=decide]'), 0, 'Lea cannot decide a rotation: no buttons');
  assert.ok((await text(d, '#drawer')).includes('None of your roles may decide this request.'), '… and the drawer says why');
  await d.keyboard.press('Escape');
  await d.keyboard.press('Control+k'); await d.keyboard.type('settings'); await d.keyboard.press('Enter');
  assert.equal(await d.$eval('nav button.active', e => e.innerText.trim()), 'Settings ▾', 'search jumps to a page');

  // admins also look after the team; people without a role get a calm empty state
  await d.selectOption('[data-change=me]', 'p-anna'); await nav(d, 'approvals');
  assert.ok((await text(d, '.side')).includes('Team'), 'team block for the admin');
  assert.ok((await text(d, '.side')).includes('needs a fresh export'), 'stale import in the team block');
  await d.screenshot({ path: 'h-home-admin.png', fullPage: true });

  // ---- rotation overview (use case 1): where every password stands, the record in a panel, few controls ----
  {
    const rowsN = () => count(d, 'table.rot tbody tr');
    await nav(d, 'home');
    assert.ok(/^\d+ passwords? (is|are) overdue, \d+ more (is|are) due within 30 days$/.test(await text(d, '.page-title')), 'the headline says what is due: ' + await text(d, '.page-title'));
    assert.deepEqual(await d.$$eval('#nav > button', b => b.map(x => x.dataset.tab)), ['home', 'approvals', 'report', 'setup'], 'four entries for an admin; the rest is behind More');
    assert.equal(await count(d, '#fbar .preset'), 4, 'four presets in the filter bar');
    assert.equal(await count(d, '#fbar select'), 0, 'the other filters are folded away');
    assert.ok((await text(d, '.auto')).startsWith('Runs by itself. On Mon '), 'what happens without anybody doing anything: ' + await text(d, '.auto'));
    const attention = await rowsN();
    assert.equal(String(attention), await d.$eval('#fbar .preset.on b', e => e.textContent), 'the active preset shows its count');
    await d.click('[data-action=preset][data-v=overdue]');
    assert.ok(await rowsN() < attention && (await d.$$eval('table.rot [data-col=due] .pill', p => p.map(x => x.innerText))).every(t => /overdue/.test(t)), 'Overdue narrows the list');
    await d.click('[data-action=preset][data-v=all]');
    assert.equal(await rowsN(), 30, 'All shows every account');
    // more filters open on demand; an active one shows as a tag that can be clicked away
    await d.click('[data-action=moreFilters]');
    await d.selectOption('#f-home-platform', 'X');
    assert.ok((await d.$$eval('table.rot [data-col=account] small', c => c.map(x => x.innerText))).every(t => t.startsWith('X')), 'the platform filter applies');
    await d.click('[data-action=moreFilters]');
    assert.equal(await text(d, '#fbar .ftag'), 'X ×', 'folded again, the filter stays visible as a tag');
    await d.click('#fbar .ftag');
    assert.equal(await rowsN(), 30);
    await d.click('[data-action=preset][data-v=attention]');
    // a row: due, reminders so far as dots, the last reminder with its recipient, the next step
    const cells = await d.$eval('table.rot tbody tr', r => Object.fromEntries([...r.cells].map(c => [c.dataset.col, c.innerText.replace(/\s*\n\s*/g, ' / ')])));
    assert.ok(/^\d+ d overdue \/ due \d+ \w+/.test(cells.due), cells.due);
    assert.ok(/^\d+ · level 3$/.test(cells.reminders) && await d.$('table.rot tbody tr .dots i.l3'), 'reminders as dots with their number and the level reached: ' + cells.reminders);
    assert.ok(/^\d+ \w+ \/ to Team mailbox$/.test(cells.last), 'the last reminder and who got it: ' + cells.last);
    assert.ok(/^Mon \d+ \w+ \/ reminder \d+ to the team mailbox · level 3$/.test(cells.next), 'the next step with its date and level: ' + cells.next);
    assert.ok(!/NaN|undefined|null/.test(await text(d, '#view')), 'no NaN/undefined/null');
    // the record opens in a panel beside the list
    const firstKey = await d.$eval('table.rot tbody tr', r => r.dataset.key);
    await d.click('table.rot tbody tr');
    assert.equal(await d.$eval('#drawer', e => e.dataset.key), firstKey);
    assert.ok(await d.$('table.rot tbody tr.cur'), 'the open row stays marked in the list');
    const panel = await text(d, '#drawer');
    assert.ok(/Next: Mon \d+ \w+ · reminder \d+ to the team mailbox/.test(panel), 'the next step leads the panel');
    assert.ok(/What was done/.test(panel) && /Reminder 1 to Team mailbox/.test(panel) && /days before the due date/.test(panel) && /Due date passed/.test(panel), 'the record of this due date: ' + panel.slice(0, 600));
    assert.ok(/Reminders 2 to \d+/.test(panel), 'a long weekly run is folded');
    await d.click('#drawer [data-action=tlOpen]');
    assert.ok(/Reminder 3 to Team mailbox/.test(await text(d, '#drawer')), '… and opens on demand');
    // arrow keys walk through the list, the panel follows
    await d.keyboard.press('ArrowDown');
    assert.notEqual(await d.$eval('#drawer', e => e.dataset.key), firstKey, 'arrow down opens the next account');
    assert.ok((await text(d, '#drawer .p-foot')).includes('2 of '), 'position in the list');
    await d.keyboard.press('ArrowUp');
    assert.equal(await d.$eval('#drawer', e => e.dataset.key), firstKey);
    // a note becomes part of the record
    await d.fill('#noteText', 'Called the owner, rotation planned for Friday'); await d.click('#drawer [data-action=addNote]'); await d.waitForTimeout(200);
    assert.ok(/Note by Anna Keller[\s\S]*Called the owner, rotation planned for Friday/.test(await text(d, '#drawer .tl')), 'the note is in the timeline');
    // escalation is on the record with its level and who was written to
    assert.ok(/Escalation · level 3 to Head of team · copy Team mailbox/.test(await text(d, '#drawer .tl')), 'the escalation to the head of team is in the timeline');
    // a reminder by hand: the form proposes who gets it, people are picked as in the account panel
    await d.click('#drawer [data-action=sendNow]');
    assert.deepEqual(await d.$$eval('#drawer .send .row2', r => r.map(x => [...x.querySelectorAll('.chip')].map(c => c.innerText.replace('×', '').split('\n').map(t => t.trim()).filter(Boolean).pop()))), [['Team mailbox'], ['Head of team']], 'To and Copy are proposed from the rules of today');
    await d.fill('#send-cc', 'mar'); await d.waitForTimeout(150);
    assert.ok(/Marc Weber/.test(await text(d, '#send-cc-suggest')), 'typing suggests people');
    await d.keyboard.press('Enter'); await d.waitForTimeout(150);
    await d.fill('#send-cc', 'agency@partner.example'); await d.waitForTimeout(150); await d.keyboard.press('Enter'); await d.waitForTimeout(150);
    await d.click('#drawer .send .row2:nth-of-type(2) .chip:first-child .x'); await d.waitForTimeout(150);
    assert.deepEqual(await d.$$eval('#drawer .send .row2:nth-of-type(2) .chip', c => c.map(x => x.innerText.replace('×', '').split('\n').map(t => t.trim()).filter(Boolean).pop())), ['Marc Weber', 'agency@partner.example'], 'copy: one removed, a person and a plain address added');
    await d.fill('#sendNote', 'Please rotate before Friday');
    await d.screenshot({ path: 'h-send.png' });
    await d.click('#drawer [data-action=sendGo]'); await d.waitForTimeout(300);
    assert.ok((await text(d, '#toast')).startsWith('Demo: the reminder is on the record'), 'the demo says that no mail left');
    assert.ok(/Reminder sent by hand by Anna Keller to Team mailbox · copy Marc Weber, agency@partner\.example[\s\S]*“Please rotate before Friday”/.test(await text(d, '#drawer .tl')), 'the hand-sent reminder with who asked, the recipients and the note: ' + (await text(d, '#drawer .tl')).slice(-400));
    assert.ok(await d.$(`table.rot tr[data-key="${firstKey}"] .dots i.h`), 'a ring in the list marks the reminder sent by hand');
    await d.click('#drawer [data-action=sendNow]'); await d.keyboard.press('Escape');
    assert.ok(!(await d.$('#drawer .send')) && await d.$eval('#drawer', e => e.classList.contains('open')), 'Esc leaves the form, not the record');
    // the password before this one
    await d.click('#drawer [data-action=otherCycle]');
    assert.ok(/closed/.test(await text(d, '#drawer .p-next')) && /Password rotated/.test(await text(d, '#drawer .tl')), 'the earlier due date with its outcome');
    const [rec] = await Promise.all([d.waitForEvent('download'), d.click('[data-action=exportRecord]')]);
    assert.ok(rec.suggestedFilename().endsWith('.xlsx'), 'the record downloads as Excel');
    const recCsv = xlsxRows(await rec.path()).join('\n');
    assert.ok(/Password rotated/.test(recCsv) && /Reminder 1/.test(recCsv) && /Called the owner/.test(recCsv), 'the exported record holds both due dates and the note');
    await d.keyboard.press('Escape');
    assert.ok(!(await d.$eval('#drawer', e => e.classList.contains('open'))) && !(await d.$('table.rot tbody tr.cur')), 'Esc closes the panel');
    const [dl] = await Promise.all([d.waitForEvent('download'), d.click('#fbar [data-action=csv]')]);
    assert.ok(dl.suggestedFilename().endsWith('.xlsx') && /Next step on/.test(xlsxRows(await dl.path())[0]), 'Export this view, as Excel');
    // quick search: always visible, narrows the list while typing, keeps the cursor in the box
    assert.ok(await d.isVisible('#qs'), 'the quick search is visible without opening Filters');
    const before = (await d.$$('table.rot tbody tr')).length, first = (await text(d, 'table.rot tbody tr:first-child td:first-child')).split('\n')[0].trim();
    await d.click('#qs'); await d.keyboard.type(first, { delay: 20 }); await d.waitForTimeout(150);
    const found = await d.$$eval('table.rot tbody tr', trs => trs.map(t => t.innerText));
    assert.ok(found.length >= 1 && found.length <= before && found.every(t => t.includes(first)), 'only matching accounts stay: ' + found.length + ' of ' + before);
    assert.equal(await d.evaluate(() => document.activeElement.id), 'qs', 'the cursor stays in the search box');
    await d.fill('#qs', 'no-such-account-xyz'); await d.waitForTimeout(150);
    assert.equal((await d.$$('table.rot tbody tr')).length, 0, 'nothing matches');
    await d.fill('#qs', ''); await d.waitForTimeout(150);
    assert.equal((await d.$$('table.rot tbody tr')).length, before, 'an empty search shows all again');
    // several accounts at once: tick them, one confirmation, each goes to its own people
    await d.check('table.rot tbody tr:nth-child(2) [data-change=sel]'); await d.check('table.rot tbody tr:nth-child(3) [data-change=sel]');
    assert.ok(!(await d.$eval('#drawer', e => e.classList.contains('open'))), 'ticking a row does not open its record');
    assert.equal((await text(d, '.selbar')).split('\n')[0], '2 accounts selected');
    await d.click('[data-action=bulkSend]');
    assert.ok(/Send a reminder for 2 accounts\?/.test(await text(d, '#modal')) && (await count(d, '#modal .sendlist li')) === 2);
    await d.click('[data-action=modalYes]'); await d.waitForTimeout(400);
    assert.equal(await count(d, 'table.rot tbody tr .dots i.h'), 3, 'three accounts now carry a hand-sent reminder');
    assert.equal(await count(d, '.selbar'), 0, 'the selection is cleared');
    await d.screenshot({ path: 'h-overview.png', fullPage: true });

    // ---- audit report: one row per due date of a period, also the passwords rotated long ago ----
    await nav(d, 'report');
    assert.ok(/^Audit report · /.test(await text(d, '.page-title')));
    const nums = await d.$$eval('.nums div', n => n.map(x => x.innerText.replace(/\s*\n\s*/g, ' ')));
    assert.ok(/^\d+ passwords came due$/.test(nums[0]) && /^\d+ rotated before the due date$/.test(nums[1]) && /^\d+ reminders sent, \d+ due dates? escalated$/.test(nums[2]) && /^\d+ of \d+ reminded with the first weekly run inside 30 days$/.test(nums[3]), nums.join(' | '));
    assert.equal(String(await rowsN()), nums[0].split(' ')[0], 'one row per due date');
    const results = await d.$$eval('table.rot [data-col=result]', c => c.map(x => x.innerText));
    assert.ok(results.some(t => /early$/.test(t)) && results.some(t => /overdue$/.test(t)), 'rotated passwords and open ones side by side: ' + results.join(','));
    await d.click('table.rot tbody tr:has([data-col=result] .p-green)');
    assert.ok(/closed/.test(await text(d, '#drawer .p-next')), 'a row of the report opens the record of that due date');
    await d.keyboard.press('Escape');
    await d.click('[data-action=preset][data-v=year]');
    assert.ok(await rowsN() >= Number(nums[0].split(' ')[0]), 'the whole year holds at least the quarter');
    const [au] = await Promise.all([d.waitForEvent('download'), d.click('#fbar [data-action=csv]')]);
    assert.ok(au.suggestedFilename().endsWith('.xlsx') && /Reminded with the first weekly run/.test(xlsxRows(await au.path())[0]), 'Export for audit, as Excel');
    await d.screenshot({ path: 'h-report.png', fullPage: true });

    // ---- set-up: three steps; every other page one click further away ----
    await nav(d, 'setup');
    assert.equal(await count(d, '.sstep'), 3);
    assert.ok(/Data[\s\S]*Team[\s\S]*Reminders/.test(await text(d, '#view')) && /Every Monday, from 30 days before the due date/.test(await text(d, '#view')));
    await d.click('.sstep [data-tab=import]');
    assert.equal(await d.$eval('.navmore > button', e => e.innerText.trim()), 'Import ▾', 'a page behind More names itself in the navigation');
    await d.click('nav [data-action=moreNav]');
    assert.deepEqual(await d.$$eval('#navmenu button', b => b.map(x => x.dataset.tab)), ['requests', 'rotations', 'access', 'accounts', 'performance', 'import', 'activity', 'settings']);
    await d.keyboard.press('Escape'); await d.click('h1');
    assert.equal(await count(d, '#navmenu'), 0, 'a click elsewhere closes the menu');
    // a team member: no Set-up, the same overview
    await d.selectOption('[data-change=me]', 'p-jon'); await nav(d, 'home');
    assert.deepEqual(await d.$$eval('#nav > button', b => b.map(x => x.dataset.tab)), ['home', 'approvals', 'report']);
    assert.equal(await rowsN(), attention, 'everybody sees the passwords');
    await d.click('table.rot tbody tr');
    assert.ok(!(await d.$('#drawer [data-action=sendNow]')) && (await count(d, '[data-change=sel]')) === 0, 'sending by hand is for admins and Importers');
    await d.keyboard.press('Escape');
    await nav(d, 'approvals');
  }
  await d.selectOption('[data-change=me]', 'p-jon');
  assert.equal(await text(d, '.page-title'), 'Nothing waits for your decision');
  assert.equal(await count(d, '.req'), 0);
  assert.ok(/See all \d+ open requests/.test(await text(d, '.queue')), 'the empty state leads to all requests');
  // narrow screen: one column, nothing wider than the screen
  await d.selectOption('[data-change=me]', 'p-anna');
  await d.setViewportSize({ width: 390, height: 844 });
  assert.ok(await d.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal overflow at 390 px');
  await d.screenshot({ path: 'h-home-390.png', fullPage: true });

  // ---- a workspace with rotations only (the first use case), and an export that came in incomplete ----
  {
    const r = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(r, 'demo-rotations');
    await r.goto('file://' + APP + '#golden'); await r.click('[data-action=demo]'); await r.selectOption('[data-change=me]', 'p-anna');
    // remove every source that is not a rotation export
    await nav(r, 'import');
    for (;;) {
      const row = await r.$('#view tr:has([data-action=removeSource]):not(:has-text("Rotation"))');
      if (!row) break;
      await (await row.$('[data-action=removeSource]')).click(); await r.click('[data-action=modalYes]'); await r.waitForTimeout(200);
    }
    assert.ok(await r.evaluate(() => window.__aa.view().sources.every(x => x.src.kind === 'rotation')), 'only rotation sources are left');
    await nav(r, 'home');
    assert.deepEqual(await r.$$eval('#nav > button', b => b.map(x => x.dataset.tab)), ['home', 'report', 'setup'], 'no Approvals entry without requests');
    assert.ok(/overdue/.test(await text(r, '.page-title')), 'the rotations are the headline: ' + await text(r, '.page-title'));
    await r.click('nav [data-action=moreNav]');
    assert.deepEqual(await r.$$eval('#navmenu button', b => b.map(x => x.dataset.tab)), ['rotations', 'accounts', 'import', 'activity', 'settings'], 'More holds only pages that have data');
    await r.click('h1');
    await r.screenshot({ path: 'h-home-rotations.png', fullPage: true });
    // nothing due: say so, with the horizon
    await r.evaluate(() => { window.__aa.data.imports.forEach(i => (i.records || []).forEach(x => { x.nextDue = '2099-01-01'; })); window.__aa.refresh(); });
    assert.equal(await text(r, '.page-title'), 'No password is due within 30 days');
    assert.ok((await text(r, '.empty')).includes('No account matches'), 'nothing needs attention');
    // a new import with far fewer accounts than the one before: the overview says so
    await r.evaluate(() => {
      const last = window.__aa.data.imports.filter(i => i.kind === 'rotation').sort((a, b) => (a.importedAt < b.importedAt ? -1 : 1)).pop();
      window.__aa.data.imports.push({ ...last, id: last.id + '-cut', importedAt: new Date().toISOString(), records: last.records.slice(0, Math.ceil(last.records.length / 2)), rowCount: Math.ceil(last.records.length / 2) });
      window.__aa.refresh();
    });
    assert.ok(/lost \d+ of \d+ accounts against the import before/.test(await text(r, '.banner.warn')), 'an export that lost many accounts is flagged: ' + await text(r, '#view'));
    await r.close();
  }

  // ================= folder: who sits here =================
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(f => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(f, { create: true }); }, FOLDER);
  const a = await ctx.newPage(); watch(a, 'A');
  const who = () => a.$eval('#who', e => e.innerText.replace(/\s+/g, ' '));
  const markers = () => a.evaluate(async f => { const ev = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(f)).getDirectoryHandle('events'); let n = 0; for await (const [, h] of ev.entries()) if (JSON.parse(await (await h.getFile()).text()).type === 'sign_in_check') n++; return n; }, FOLDER);
  await a.goto('http://localhost:8771/#golden');
  await a.click('[data-action=connect]'); await a.click('[data-action=modalYes]'); await a.waitForTimeout(400);
  await stampAll(a, FOLDER, ANNA);
  for (const [n, e, r] of [['Anna Keller', ANNA, 'r-lead'], ['Lea Brunner', LEA, 'r-comms']]) {
    await a.click('[data-action=editPerson]'); await a.fill('#pe-n', n); await a.fill('#pe-e', e); await a.check(`.pe-r[value=${r}]`); await a.click('[data-action=savePerson]'); await a.waitForTimeout(200);
    await stampAll(a, FOLDER, ANNA);
  }
  assert.equal(await who(), 'Anna Keller · sign-in confirmed', 'recognised by the sign-in on her own files');
  assert.equal(await count(a, '[data-change=me]'), 0, 'nothing to choose');
  assert.equal(await markers(), 0, 'the browser that set the folder up needs no marker');

  // a browser that never wrote into this folder: opens the remembered folder itself, writes one marker, waits
  await a.evaluate(() => { localStorage.removeItem('aa_sent'); localStorage.removeItem('aa_signin'); localStorage.removeItem('aa_me'); });
  await a.goto('http://localhost:8771/#golden'); await a.reload(); await a.waitForTimeout(700);
  assert.ok((await text(a, '#hdr')).includes('Team folder: ' + FOLDER), 'the remembered folder opens without a click');
  assert.equal(await who(), 'confirming your sign-in…');
  assert.equal(await count(a, '[data-change=me]'), 1, 'until then a name can be chosen as a preview');
  assert.equal(await markers(), 1, 'one marker event for the identity flow to stamp');
  await a.reload(); await a.waitForTimeout(700);
  assert.equal(await markers(), 1, 'no second marker while the first one waits');
  await stampAll(a, FOLDER, LEA);   // the flow stamps the marker with the sign-in of that computer: Lea's
  assert.equal(await who(), 'Lea Brunner · sign-in confirmed');
  assert.equal(await count(a, '[data-change=me]'), 0);
  await nav(a, 'activity');
  assert.ok((await text(a, '#view')).includes('opened the tool in a new browser (sign-in check)'), 'the marker is visible in Activity');
  // after a restart (the Monday case): known at once, nothing is written, nothing to wait for
  await a.reload(); await a.waitForTimeout(700);
  assert.equal(await who(), 'Lea Brunner · sign-in confirmed', 'known at once after a restart');
  assert.equal(await markers(), 1);
  // "Switch folder" does not bounce straight back into the folder: the landing page offers it with one click
  await a.click('[data-action=leave]'); await a.waitForTimeout(300);
  assert.equal(await a.$eval('#btnReconnect', e => e.style.display !== 'none' && e.textContent), `Open “${FOLDER}”`);
  await a.screenshot({ path: 'h-landing-remembered.png' });

  assert.deepStrictEqual(errors, []);
  console.log('home: ok');
  console.log('ERRORS:', errors.length ? errors : 'none');
  await browser.close(); srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

// The home screen ("Waiting for you") and the sign-in recognition. Assert-based; screenshots go to tests/output.
// Demo part: the queue of the chosen persona, one action row per request, reject with a reason, undo, one status,
// the search, the team block for admins, narrow screens. Folder part (OPFS stands in for the synced folder, the test
// writes the identity stamps): a browser is recognised by the sign-in on its own files, a new browser writes one
// marker event, and after a restart the person is known at once.
const { chromium } = require('playwright');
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
  // the tool opens on the queue of a persona, not on a page of numbers
  assert.equal(await d.$eval('nav button.active', e => e.dataset.tab), 'home');
  assert.ok(await d.$eval('[data-change=me]', s => !!s.value), 'the demo starts with a persona');
  assert.equal(await count(d, '.kpi'), 0, 'no KPI tiles: the counts live in the navigation');
  assert.ok(!(await text(d, '#hdr')).includes('NOTHING'), 'no all-caps in the header');

  await d.selectOption('[data-change=me]', 'p-lea');
  assert.equal(await text(d, '.page-title'), '3 requests wait for your decision');
  assert.equal(await d.$eval('nav [data-tab=home] .count', e => e.textContent), '3');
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
  await d.click('nav [data-tab=requests]');
  assert.equal(await d.$eval('nav [data-tab=home] .count', e => e.textContent), '1', 'the approval was written when the page was left');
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
  assert.equal(await d.$eval('nav button.active', e => e.dataset.tab), 'settings', 'search jumps to a page');

  // admins also look after the team; people without a role get a calm empty state
  await d.selectOption('[data-change=me]', 'p-anna'); await d.click('nav [data-tab=home]');
  assert.ok((await text(d, '.side')).includes('Team'), 'team block for the admin');
  assert.ok((await text(d, '.side')).includes('needs a fresh export'), 'stale import in the team block');
  await d.screenshot({ path: 'h-home-admin.png', fullPage: true });

  // ---- passwords to rotate (use case 1): due accounts by bucket, the people per account, the last reminder ----
  {
    const due = () => text(d, '.due');
    assert.ok(await d.$('.queue .due'), 'an admin sees the passwords to rotate, below the requests');
    assert.deepEqual(await d.$$eval('.due h3', h => h.map(x => x.dataset.bucket)), ['overdue', 'week', 'month'], 'most urgent bucket first');
    assert.ok(/Overdue · \d+/.test(await due()) && /Due within 7 days · \d+/.test(await due()) && /Due within 30 days · \d+/.test(await due()), 'each bucket with its count');
    assert.ok((await d.$$eval('.due ul', l => l.map(u => u.children.length))).every(n => n >= 1 && n <= 5), 'at most five accounts per bucket');
    assert.ok((await due()).includes('Reminders go to the team mailbox'), 'how reminders travel is said once, not per row');
    const cells = await d.$eval('.due li button', b => [...b.children].map(c => c.dataset.col + '=' + c.innerText.replace(/\s*\n\s*/g, ' / ')));
    assert.equal(cells.length, 4, 'due, account, people, last reminder: ' + cells.join(' | '));
    assert.ok(/^due=\d+ d overdue$/.test(cells[0]), cells[0]);
    assert.ok(/^account=\S+ \/ \S+/.test(cells[1]), 'account with its platform: ' + cells[1]);
    assert.ok(/^people=Team mailbox \/ no person found · owner \S+/.test(cells[2]), 'nobody found: the team mailbox, and the owner is shown: ' + cells[2]);
    assert.equal(cells[3], 'reminded=Not reminded yet');
    assert.ok(!/rotations? overdue/.test(await text(d, '.side')), 'overdue rotations are not repeated in the team block');
    assert.ok(!/NaN|undefined|null/.test(await due()), 'no NaN/undefined/null');
    // the row opens the account; a recipient set there shows on the home screen
    const firstKey = await d.$eval('.due li button', b => b.dataset.key);
    await d.click('.due li button');
    assert.equal(await d.$eval('#drawer', e => e.dataset.key), firstKey, 'the row opens its account');
    await d.fill('#rcpt-input', 'lena.brandt@example.com'); await d.waitForTimeout(150); await d.keyboard.press('Enter'); await d.waitForTimeout(300);
    await d.click('[data-action=closeDrawer]');
    const people = await text(d, `.due li button[data-key="${firstKey}"] [data-col=people]`);
    assert.ok(people.includes('lena.brandt@example.com') && people.includes('set by hand') && people.includes('owner'), 'a person set by hand, and still the owner: ' + people);
    // more than five in a bucket: one link to the Rotations tab, filtered to that bucket
    await d.click('.due [data-action=goto][data-preset="b:month"]');
    assert.equal(await d.$eval('nav button.active', e => e.dataset.tab), 'rotations');
    assert.equal(await d.$eval('#f-rotations-b', e => e.value), 'month', 'the Rotations tab opens filtered to the bucket');
    await d.click('nav [data-tab=home]');
    // an approver without Admin or Importer is not shown the team's rotations …
    await d.selectOption('[data-change=me]', 'p-lea');
    assert.equal(await count(d, '.due'), 0, 'Lea: no rotations on her home screen');
    // … only an account assigned to her
    await d.selectOption('[data-change=me]', 'p-anna');
    await d.click('.due li button'); await d.selectOption('[data-change=assign]', 'p-jon'); await d.waitForTimeout(300); await d.click('[data-action=closeDrawer]');
    await d.selectOption('[data-change=me]', 'p-jon');
    assert.equal(await count(d, '.due li'), 1, 'Jon sees the one account assigned to him');
    assert.ok((await due()).includes('assigned to you'));
    assert.equal(await text(d, '.page-title'), '1 password is due for rotation', 'no request waits for Jon: the rotation is the headline');
    await d.selectOption('[data-change=me]', 'p-anna');
    await d.click('.due li button'); await d.selectOption('[data-change=assign]', ''); await d.waitForTimeout(300); await d.click('[data-action=closeDrawer]');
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
    await r.click('nav [data-tab=import]');
    for (;;) {
      const row = await r.$('#view tr:has([data-action=removeSource]):not(:has-text("Rotation"))');
      if (!row) break;
      await (await row.$('[data-action=removeSource]')).click(); await r.click('[data-action=modalYes]'); await r.waitForTimeout(200);
    }
    assert.ok(await r.evaluate(() => window.__aa.view().sources.every(x => x.src.kind === 'rotation')), 'only rotation sources are left');
    await r.click('nav [data-tab=home]');
    assert.ok(/^\d+ passwords are due for rotation$/.test(await text(r, '.page-title')), 'the rotations are the headline: ' + await text(r, '.page-title'));
    assert.equal(await count(r, '.req'), 0);
    await r.screenshot({ path: 'h-home-rotations.png', fullPage: true });
    // nothing due: say so, with the horizon
    await r.evaluate(() => { window.__aa.data.imports.forEach(i => (i.records || []).forEach(x => { x.nextDue = '2099-01-01'; })); window.__aa.refresh(); });
    assert.equal(await text(r, '.page-title'), 'No password is due within 30 days');
    assert.equal(await count(r, '.due'), 0);
    // a new import with far fewer accounts than the one before: the team block says so
    await r.evaluate(() => {
      const last = window.__aa.data.imports.filter(i => i.kind === 'rotation').pop();
      window.__aa.data.imports.push({ ...last, id: last.id + '-cut', importedAt: new Date().toISOString(), records: last.records.slice(0, Math.ceil(last.records.length / 2)), rowCount: Math.ceil(last.records.length / 2) });
      window.__aa.refresh();
    });
    assert.ok(/lost \d+ of \d+ accounts/.test(await text(r, '.side')), 'an export that lost many accounts is flagged: ' + await text(r, '.side'));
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
  await a.click('nav [data-tab=activity]');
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

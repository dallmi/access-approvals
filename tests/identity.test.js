// Verified status in the UI (spec 5.5, 5.6; Task 9). Folder mode on OPFS; the test writes the identity stamps the
// way the flow would (stamps/<eventId>.json) and makes the page read them at once (window.__aa.poll, #golden).
// Anna is the first admin (stamps/_bootstrap.json), Lea an approver. Assert-based; screenshots go to tests/output.
const { chromium } = require('playwright');
const assert = require('assert');
const { stampAll } = require('./fake-stamps.js');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const http = require('http'); const fs = require('fs');
const APP = path.join(ROOT, 'app/access-approvals.html');
const FOLDER = 'idtest', ANNA = 'anna@example.com', LEA = 'lea@example.com';

// requests nobody in the team filed or benefits from; "New access" is in Lea's role (Communications Manager)
const REQUESTS = { items: [1, 2, 3, 4].map(n => ({ ticket: 'R-' + n, target: '@ceo_office', network: 'LinkedIn', category: 'New access', beneficiary: 'Paul Huber', requester: 'Nina Graf', created: '2026-12-0' + n + 'T10:15:00Z', state: 'Awaiting approval' })) };

// stamps the decision on `ticket` (not stamped yet) as the flow would: createdBy/modifiedBy as given, then polls once
async function stampDecision(page, ticket, createdBy, modifiedBy) {
  return page.evaluate(async ({ folder, ticket, createdBy, modifiedBy }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const events = await root.getDirectoryHandle('events'), stamps = await root.getDirectoryHandle('stamps', { create: true });
    const have = new Set(); for await (const [n] of stamps.entries()) have.add(n);
    let hit = null;
    for await (const [name, h] of events.entries()) {
      const e = JSON.parse(await (await h.getFile()).text());
      if (e.type === 'decision_recorded' && e.payload.itemKey.endsWith(':' + ticket) && !have.has(e.id + '.json')) hit = { name, e };
    }
    if (!hit) throw new Error('no unstamped decision on ' + ticket);
    const w = await (await stamps.getFileHandle(hit.e.id + '.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ eventId: hit.e.id, fileName: hit.name, createdBy, modifiedBy, created: hit.e.at, modified: hit.e.at, versionLabel: modifiedBy === createdBy ? '1.0' : '2.0', stampedAt: hit.e.at }));
    await w.close();
    await window.__aa.poll();
    return hit.e.id;
  }, { folder: FOLDER, ticket, createdBy, modifiedBy });
}

(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(APP)); }).listen(8770);
  const browser = await chromium.launch(); const errors = [];
  const watch = (p, n) => { p.on('pageerror', e => errors.push(n + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(n + ': ' + m.text()); }); };
  const text = (p, sel) => p.$eval(sel, e => e.innerText);
  // The tool takes "who sits here" from the sign-in on the files this browser wrote. One test browser plays several
  // people, so this makes it the browser of `email`: the remembered sign-in is set, the files written so far forgotten.
  const browserOf = (p, email) => p.evaluate(email => { localStorage.setItem('aa_signin', JSON.stringify({ [window.__aa.wsKey()]: { email } })); localStorage.setItem('aa_sent', '{}'); window.__aa.refresh(); }, email);
  const whoIs = p => p.$eval('#who', e => e.innerText.replace(/\s+/g, ' '));

  // ---- demo: no admins exist, so the configuration stays editable (carry item 5)
  const d = await browser.newPage({ viewport: { width: 1360, height: 900 } }); watch(d, 'demo');
  await d.goto('file://' + APP); await d.click('[data-action=demo]');
  await d.click('nav [data-tab=settings]'); await d.click('[data-action=settingsTab][data-sub=workflows]');
  assert.ok(!(await text(d, '#view')).includes('Only admins can change this.'), 'demo: workflows editable');
  assert.equal(await d.$eval('#wf-req-decide', e => e.disabled), false);
  assert.ok(!(await text(d, '#hdr')).includes('sign-in is confirmed'), 'demo: no sign-in line');

  // ---- folder workspace set up by Anna
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(f => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(f, { create: true }); }, FOLDER);
  const a = await ctx.newPage(); watch(a, 'A');
  await a.goto('http://localhost:8770/#golden');
  await a.click('[data-action=connect]'); await a.click('[data-action=modalYes]'); await a.waitForTimeout(400);
  assert.ok((await text(a, '#toast')).includes('Add your team first — give yourself Admin and Importer'), 'setup toast');
  // folder mode: the header says the sign-in is being confirmed; until then "You are" is a preview
  assert.equal(await whoIs(a), 'confirming your sign-in…', 'header line in folder mode');
  assert.ok(await a.$('[data-change=me]'), 'name picker while the sign-in is not confirmed');
  assert.ok((await text(a, '#view')).includes('No admin is set up yet. The site owner must create stamps/_bootstrap.json'), 'no-bootstrap banner');
  await stampAll(a, FOLDER, ANNA);   // writes _bootstrap.json (Anna) and stamps the set-up events as Anna
  assert.ok(!(await text(a, '#view')).includes('No admin is set up yet'), 'banner gone once the bootstrap file exists');
  // the set-up files of this browser are stamped as Anna: the sign-in is known, but nobody carries the address yet
  assert.equal(await whoIs(a), ANNA + ' · not on the team list', 'confirmed sign-in without a person');
  assert.ok(!(await a.$('[data-change=me]')), 'no name picker once the sign-in is confirmed');

  // people: a role needs an e-mail address
  await a.click('[data-action=editPerson]'); await a.fill('#pe-n', 'Nomail Person'); await a.check('.pe-r[value=r-lead]'); await a.click('[data-action=savePerson]');
  assert.ok(/e-mail address/.test(await text(a, '#toast')), 'role without e-mail refused');
  assert.ok(await a.$('#modal #pe-n'), 'editor stays open');
  await a.click('[data-action=modalNo]');
  // Anna imports below, so she holds `importer` (R14)
  for (const [n, e, rs] of [['Anna Keller', ANNA, ['r-lead', 'importer']], ['Lea Brunner', LEA, ['r-comms']]]) {
    await a.click('[data-action=editPerson]'); await a.fill('#pe-n', n); await a.fill('#pe-e', e); for (const r of rs) await a.check(`.pe-r[value=${r}]`); await a.click('[data-action=savePerson]'); await a.waitForTimeout(200);
    await stampAll(a, FOLDER, ANNA);
  }
  assert.ok(!(await text(a, '#view')).includes('Nomail Person'), 'the refused person was not written');
  // Anna imports the requests (import stamped as Anna); the tool knows her from the sign-in, nothing to choose
  assert.equal(await whoIs(a), 'Anna Keller · sign-in confirmed', 'recognised by sign-in');
  await a.click('nav [data-tab=import]');
  await a.setInputFiles('#fileIn', { name: 'requests.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(REQUESTS)) }); await a.waitForTimeout(300);
  await a.selectOption('[data-wiz=kind]', 'request'); await a.waitForTimeout(150); await a.fill('[data-wiz=newName]', 'Request portal');
  await a.click('[data-action=wizCommit]'); await a.waitForTimeout(300);
  assert.ok((await text(a, '#view')).includes('Awaiting confirmation'), 'import awaits its stamp');
  await stampAll(a, FOLDER, ANNA);
  assert.ok((await text(a, '#view')).includes('Confirmed · ' + ANNA), 'import confirmed');

  const open = async ticket => { await a.click('nav [data-tab=requests]'); await a.click(`tbody tr:has-text("${ticket}")`); await a.waitForTimeout(150); };
  // an approval is written after the moment in which it can be taken back; flush writes it at once
  const approve = async ticket => { await open(ticket); await a.click('#drawer [data-action=decide][data-decision=approved]'); await a.evaluate(() => window.__aa.flush()); await a.waitForTimeout(250); };
  const drawer = () => text(a, '#drawer');

  // 1. Lea approves in her browser: awaiting confirmation, the request is still pending
  await browserOf(a, LEA);
  assert.equal(await whoIs(a), 'Lea Brunner · sign-in confirmed');
  await approve('R-1');
  assert.ok((await text(a, '#toast')).includes('Approval saved — it counts once your sign-in is confirmed (usually 5–8 minutes); then complete it in the source tool'), 'stamp-mode decide toast');
  let dr = await drawer();
  assert.ok(dr.includes('Awaiting confirmation'), 'R-1 awaiting');
  assert.ok(!dr.includes('Approved here'), 'R-1 not approved yet');
  assert.ok(!(await a.$('[data-action=decide]')), 'no second decision while the first awaits its check');
  assert.ok(dr.includes('It counts once your sign-in is confirmed (usually 5–8 minutes).'), 'the wait is explained where the decision was made');
  // U4: the Requests table says it too
  await a.click('[data-action=closeDrawer]'); await a.click('nav [data-tab=requests]');
  assert.ok((await text(a, '#view tr:has-text("R-1")')).includes('Awaiting confirmation'), 'U4: Requests table shows Awaiting confirmation for R-1');
  assert.ok(!(await text(a, '#view tr:has-text("R-2")')).includes('Awaiting confirmation'), 'U4: not for a request without a decision');
  await open('R-1');
  await a.screenshot({ path: 'id-drawer-awaiting.png' });
  // 2. the stamp arrives with Lea's sign-in: confirmed within one poll, the request counts as approved
  await stampDecision(a, 'R-1', LEA, LEA);
  dr = await drawer();
  assert.ok(dr.includes('Confirmed · ' + LEA), 'R-1 confirmed');
  assert.ok(dr.includes('Approved here'), 'R-1 approved');
  await a.screenshot({ path: 'id-drawer-confirmed.png' });
  // 3. the tool still shows Lea, but the sign-in on the file is Anna's: counted for Anna, marked
  await approve('R-2');
  await stampDecision(a, 'R-2', ANNA, ANNA);
  dr = await drawer();
  assert.equal(await whoIs(a), 'Anna Keller · sign-in confirmed', 'the browser follows the newest confirmed sign-in');
  assert.ok(dr.includes('Name ≠ sign-in'), 'R-2 name mismatch');
  assert.ok(/Approved by Anna Keller/.test(dr), 'R-2 attributed to Anna: ' + dr);
  assert.ok(dr.includes('Confirmed · ' + ANNA), 'R-2 confirmed as Anna');
  assert.ok(dr.includes('Approved here'), 'R-2 counts');
  await a.screenshot({ path: 'id-drawer-mismatch.png' });
  // 4. the file was changed after creation (modifiedBy ≠ createdBy): not counted
  await browserOf(a, LEA);
  await approve('R-3');
  await stampDecision(a, 'R-3', LEA, ANNA);
  dr = await drawer();
  assert.ok(dr.includes('Changed after creation'), 'R-3 tampered');
  assert.ok(!dr.includes('Approved here'), 'R-3 does not count');
  // 4b. R13: the flow's stamp carries the content; Anna then edits Lea's R-1 file (the flow records the change but
  // keeps the original body): shown as changed, the original still counts
  await a.evaluate(async ({ folder, ticket, editor }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const events = await root.getDirectoryHandle('events'), stamps = await root.getDirectoryHandle('stamps');
    for await (const [name, h] of events.entries()) {
      const e = JSON.parse(await (await h.getFile()).text());
      if (e.type !== 'decision_recorded' || !e.payload.itemKey.endsWith(':' + ticket)) continue;
      const sh = await stamps.getFileHandle(e.id + '.json');
      const st = JSON.parse(await (await sh.getFile()).text());
      const forged = { ...e, payload: { ...e.payload, decision: 'rejected' } };
      let w = await h.createWritable(); await w.write(JSON.stringify(forged)); await w.close();
      w = await sh.createWritable(); await w.write(JSON.stringify({ ...st, fileName: name, event: e, modifiedBy: editor, versionLabel: '2.0' })); await w.close();
    }
    await window.__aa.poll();
  }, { folder: FOLDER, ticket: 'R-1', editor: ANNA });
  await open('R-1');
  dr = await drawer();
  assert.ok(dr.includes('File changed after creation · original counts'), 'R-1 changed: ' + dr);
  assert.ok(dr.includes('Approved here'), 'R-1 still counts from the stamp body');
  await a.click('[data-action=closeDrawer]');
  // the same badges in Activity
  await a.click('nav [data-tab=activity]'); await a.waitForTimeout(300);
  const act = await text(a, '#view');
  for (const b of ['Confirmed · ' + LEA, 'Name ≠ sign-in', 'Changed after creation', 'File changed after creation · original counts']) assert.ok(act.includes(b), 'activity: ' + b);
  await a.screenshot({ path: 'id-activity.png', fullPage: true });

  // 5. a non-admin sees the workflow configuration read-only
  await a.click('nav [data-tab=settings]'); await a.click('[data-action=settingsTab][data-sub=workflows]');
  assert.ok((await text(a, '#view')).includes('Only admins can change this.'), 'read-only note for Lea');
  assert.equal(await a.$eval('#wf-req-decide', e => e.disabled), true);
  assert.equal(await a.$eval('[data-action=saveWorkflow]', e => e.disabled), true);
  await a.screenshot({ path: 'id-workflows-readonly.png', fullPage: true });

  // 6. the admin raises required approvals to 2: a new version appears in the history once her sign-in is stamped
  await browserOf(a, ANNA);
  assert.ok(!(await text(a, '#view')).includes('Only admins can change this.'), 'editable for Anna');
  assert.ok((await text(a, '#wf-history')).includes('v1'));
  assert.equal(await a.$eval('[data-action=saveWorkflow]', e => e.textContent.trim()), 'Save as v2');
  await a.selectOption('#wf-req-decide', '2'); await a.click('[data-action=saveWorkflow]'); await a.waitForTimeout(250);
  assert.ok((await text(a, '#wf-history')).includes('Awaiting confirmation'), 'new version awaits its stamp');
  await stampAll(a, FOLDER, ANNA);
  const hist = await text(a, '#wf-history');
  assert.ok(/v2/.test(hist), 'v2 in history: ' + hist);
  assert.ok(hist.includes('stages.decide.required: 1 → 2'), 'field diff: ' + hist);
  assert.equal(await a.$eval('#wf-req-decide', e => e.value), '2');
  // "Who could approve?" for a current request: per stage, the people and whether they may
  await a.selectOption('#wf-who', { label: 'R-4 · @ceo_office · New access' });
  const who = await text(a, '#wf-who-out');
  assert.ok(/Anna Keller/.test(who) && /Lea Brunner/.test(who), 'who could approve: ' + who);
  await a.screenshot({ path: 'id-workflows-admin.png', fullPage: true });

  // 7. R14 in the UI: the Import tab is closed to people without `importer`; imports by them are listed as ignored
  const CLOSED = 'Only people with the Importer role can import. Ask an admin to grant it in Settings › People.';
  await a.click('nav [data-tab=import]');
  assert.ok(await a.$('#drop') && await a.$('#fileIn'), 'Importer (Anna) sees the drop zone');
  assert.ok(!(await text(a, '#view')).includes(CLOSED), 'no closed note for an Importer');
  await browserOf(a, LEA);
  assert.ok(!(await a.$('#drop')) && !(await a.$('#fileIn')), 'non-Importer (Lea): no drop zone, no file input');
  assert.ok((await text(a, '#view')).includes(CLOSED), 'non-Importer sees why');
  // Lea writes an import file anyway (members can write imports/); the flow stamps it with her sign-in
  await a.evaluate(async ({ folder }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const imports = await root.getDirectoryHandle('imports');
    let src = null;
    for await (const [, d] of imports.entries()) if (d.kind === 'directory') for await (const [n, h] of d.entries()) src = { d, n, text: await (await h.getFile()).text() };
    const i = JSON.parse(src.text);
    const forged = { ...i, id: 'forgedbylea', importedAt: new Date().toISOString(), importedBy: 'Lea Brunner', fileName: 'forged.json', records: JSON.parse(JSON.stringify(i.records).split('R-4').join('R-99')) };
    const w = await (await src.d.getFileHandle('forged-' + src.n, { create: true })).createWritable(); await w.write(JSON.stringify(forged)); await w.close();
  }, { folder: FOLDER });
  await stampAll(a, FOLDER, LEA);
  const hrow = await text(a, '#view tr:has-text("forged.json")');
  assert.ok(hrow.includes('Not from an Importer · ignored'), 'history marks the import of a non-Importer: ' + hrow);
  assert.ok(!hrow.includes('Confirmed'), 'not confirmed');
  // an import changed after creation (legacy stamp without the file body): history says only "Not trusted"; Activity says why
  await a.evaluate(async ({ folder, email, other }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const imports = await root.getDirectoryHandle('imports'), stamps = await root.getDirectoryHandle('stamps');
    let src = null;
    for await (const [, d] of imports.entries()) if (d.kind === 'directory') for await (const [n, h] of d.entries()) if (!n.startsWith('forged-')) src = { d, n, text: await (await h.getFile()).text() };
    const i = { ...JSON.parse(src.text), id: 'tamperedx', importedAt: new Date().toISOString(), fileName: 'tampered.json' };
    const put = async (dir, n, o) => { const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(JSON.stringify(o)); await w.close(); };
    window.__aa.data.imports.push({ ...i, _file: 'tampered-' + src.n });   // the page lists import files only when it connects; hand it this one
    await put(stamps, 'import-tamperedx.json', { eventId: 'tamperedx', fileName: 'tampered-' + src.n, createdBy: email, modifiedBy: other, created: i.importedAt, modified: i.importedAt, versionLabel: '2.0', stampedAt: i.importedAt });
    await window.__aa.poll();
  }, { folder: FOLDER, email: ANNA, other: LEA });
  await a.click('nav [data-tab=import]');
  const trows = (await a.$$eval('#view tr', r => r.map(x => x.innerText))).filter(t => t.includes('tampered.json'));
  assert.ok(trows.some(t => t.includes('Not trusted')) && !trows.some(t => t.includes('Changed after creation')), 'history row says only Not trusted: ' + trows.join(' | '));
  await a.click('nav [data-tab=activity]'); await a.waitForTimeout(200);
  const tact = await text(a, '#view tr:has-text("tampered.json")');
  assert.ok(tact.includes('Changed after creation') && !tact.includes('Not trusted'), 'Activity gives the detailed cause for the tampered import: ' + tact);
  await a.click('nav [data-tab=import]');
  { const rows = await a.$$eval('#view tr', r => r.map(x => x.innerText)); assert.ok(rows.some(t => t.includes('requests.json') && t.includes('Confirmed · ' + ANNA)), 'Anna import still confirmed: ' + rows.join(' | ')); }
  await a.click('nav [data-tab=requests]'); await a.waitForTimeout(150);
  assert.ok(!(await text(a, '#view')).includes('R-99'), 'records of the ignored import are not shown');
  assert.ok((await text(a, '#view')).includes('R-4'), 'the Importer\'s records still are');
  // Settings > Roles: Importer is built-in and read-only
  await a.click('nav [data-tab=settings]'); await a.click('[data-action=settingsTab][data-sub=general]');
  const irow = await a.$('#view tr:has(b:text-is("Importer"))');
  assert.ok(irow, 'Importer is listed in Settings > Roles');
  assert.ok((await irow.innerText()).includes('May import exports from source tools'), 'with its description');
  assert.ok(!(await irow.$('[data-action=editRole]')), 'Importer has no edit button');
  const arow = await a.$('#view tr:has(b:text-is("Admin"))');
  assert.ok(arow && !(await arow.$('[data-action=editRole]')), 'Admin the same');
  assert.ok(await a.$('#view tr:has-text("Social Media Lead") [data-action=editRole]'), 'a custom role stays editable');
  await a.screenshot({ path: 'id-import-closed.png', fullPage: true });

  // ---- the send log (plan 5): a reminder_sent from the flow account shows in Activity and as Last reminded on the item
  await browserOf(a, ANNA);
  await a.click('nav [data-tab=import]');
  await a.setInputFiles('#fileIn', { name: 'safes.csv', mimeType: 'text/csv', buffer: Buffer.from('Account;Platform;Last rotated;Safe\nvaultacc_one;Portal;2026-11-01;SAFE-ALPHA\nvaultacc_two;Portal;2026-11-02;SAFE-ALPHA\n') }); await a.waitForTimeout(300);
  // C1: count digest writes; the digest written right after the import still holds the unstamped state
  await a.evaluate(() => { const P = window.__aa.stores.FolderStore.prototype, w = P.writeDigest; window.__digestWrites = 0; P.writeDigest = function (d) { window.__digestWrites++; return w.call(this, d); }; });
  await a.fill('[data-wiz=newName]', 'Safe export'); await a.click('[data-action=wizCommit]'); await a.waitForTimeout(1800);
  const readDigest = () => a.evaluate(async f => {
    const st = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(f)).getDirectoryHandle('state');
    return JSON.parse(await (await (await st.getFileHandle('digest.json')).getFile()).text());
  }, FOLDER);
  const feedOf = d => ((d.rotationReminders || {}).feedingSources || []).find(x => x.name === 'Safe export');
  assert.ok(!(feedOf(await readDigest()) || {}).lastImport, 'before the stamp the digest does not count the import yet');
  await stampAll(a, FOLDER, ANNA);   // the stamp arrives with a poll: the digest is rewritten
  await a.waitForTimeout(1800);
  { const f = feedOf(await readDigest());
    assert.ok(f && f.lastImport && f.freshUntil, 'after the stamp the digest has the import in feedingSources: ' + JSON.stringify(f)); }
  const writes = await a.evaluate(() => window.__digestWrites);
  await a.evaluate(() => window.__aa.poll()); await a.waitForTimeout(1800);   // nothing new: no rewrite
  assert.equal(await a.evaluate(() => window.__digestWrites), writes, 'a poll with nothing new does not rewrite the digest');
  // a poll that brings a file but leaves the digest content as it is (an unstamped note: it does not count yet)
  await a.evaluate(async f => {
    const e = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(f)).getDirectoryHandle('events'), at = new Date().toISOString();
    const w = await (await e.getFileHandle(at.replace(/[:.]/g, '-') + '_anna-keller_nt000001.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ id: 'nt000001', type: 'note_added', at, by: 'Anna Keller', payload: { itemKey: 'rotation:none', text: 'check' } })); await w.close();
    await window.__aa.poll();
  }, FOLDER);
  await a.waitForTimeout(1800);
  assert.equal(await a.evaluate(() => window.__digestWrites), writes, 'an unchanged digest is not written again');
  const rkeys = await a.evaluate(() => window.__aa.buildDigest().rotationReminders.accounts.map(x => x.key));
  assert.ok(rkeys.length === 2, 'two rotation items: ' + rkeys.length);
  await a.evaluate(async ({ folder, keys }) => {
    const r = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder), e = await r.getDirectoryHandle('events');
    const put = async (dir, n, obj) => { const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(JSON.stringify(obj)); await w.close(); };
    const t0 = Date.now() - 5000, setAt = new Date(t0).toISOString();
    await put(e, setAt.replace(/[:.]/g, '-') + '_anna-keller_fa000001.json', { id: 'fa000001', type: 'settings_set', at: setAt, by: 'Anna Keller', payload: { key: 'flowAccounts', value: ['flow@example.com'] } });
    const stamps = await r.getDirectoryHandle('stamps', { create: true });
    const sent = async (id, at, payload) => {
      const name = at.replace(/[:.]/g, '-') + '_power-automate_' + id + '.json';
      await put(e, name, { id, type: 'reminder_sent', at, by: 'Power Automate', payload });
      await put(stamps, id + '.json', { eventId: id, fileName: name, createdBy: 'flow@example.com', modifiedBy: 'flow@example.com', created: at, modified: at, versionLabel: '1.0', stampedAt: at });
    };
    await sent('rs000001', new Date(t0 + 1000).toISOString(), { kind: 'team', group: 'SAFE-ALPHA', to: ['team@example.com'], cc: [], itemKeys: keys });
    await sent('rs000002', new Date(t0 + 2000).toISOString(), { kind: 'held', reason: 'stale-import', group: null, to: [], cc: [], itemKeys: [] });
    await sent('rs000003', new Date(t0 + 3000).toISOString(), { kind: 'other', group: null, to: [], cc: [], itemKeys: [] });
  }, { folder: FOLDER, keys: rkeys });
  await stampAll(a, FOLDER, ANNA);   // the setting counts from the admin; the flow's files already carry its stamp
  await a.waitForTimeout(300);
  await a.click('nav [data-tab=activity]'); await a.waitForTimeout(200);
  const actText = await text(a, '#view');
  assert.ok(actText.includes('Reminder sent to the team mailbox (2 accounts)'), 'Activity: team reminder text');
  assert.ok(actText.includes('Reminders held: exports too old'), 'Activity: held text');
  assert.ok(actText.includes('Reminder event (other)'), 'Activity: neutral text for an unknown kind');
  await a.click('nav [data-tab=rotations]'); await a.fill('#q-rotations', 'vaultacc_'); await a.waitForTimeout(150);
  { const heads = await a.$$eval('thead th', t => t.map(x => x.innerText.replace(/[▲▼]/g, '').trim())), li = heads.indexOf('Last reminded');
    const cells = await a.$$eval('tbody tr', (r, i) => r.map(x => x.cells[i].innerText), li);
    assert.ok(li >= 0 && cells.length === 2 && cells.every(t => t !== '—' && !/NaN|undefined|null/.test(t)), 'Last reminded is set on both items: ' + cells.join('|')); }
  await a.fill('#q-rotations', '');

  assert.deepStrictEqual(errors, []);
  console.log('identity: ok');
  console.log('ERRORS:', errors.length ? errors : 'none');
  await browser.close(); srv.close();
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });

// Captures today's derived state of the demo into tests/golden/demo.json (deterministic: frozen clock, UTC, seeded Math.random).
// Usage: node tests/golden/capture.js
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const { reduceView, reduceDigest } = require('./reduce.js');
const APP = path.join(__dirname, '../../app/access-approvals.html');
const OUT = path.join(__dirname, 'demo.json');
const NOW = new Date('2026-12-09T09:00:00Z');

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'UTC', locale: 'en-GB' });
  await ctx.addInitScript(() => { let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(NOW); // frozen Date, timers keep running; install() lets time tick and is not stable
  await page.goto('file://' + APP + '#golden');
  await page.click('[data-action=demo]'); await page.waitForTimeout(300);
  await page.selectOption('[data-change=me]', 'p-lea');
  await page.click('nav [data-tab=requests]');
  await page.check('[data-change=mine]');
  await page.click('tbody tr'); await page.waitForTimeout(250);
  await page.fill('#decComment', 'Fine for Q1');
  await page.click('[data-action=decide][data-decision=approved]'); await page.waitForTimeout(200);
  await page.fill('#noteText', 'Checked with requester'); await page.click('[data-action=addNote]'); await page.waitForTimeout(150);
  // byKey (a Map of the same item objects) is dropped in the page; everything else is plain JSON
  const raw = await page.evaluate(() => {
    const a = window.__aa, { byKey, ...view } = a.derive();
    return { events: a.data.events, imports: a.data.imports, view, digest: a.buildDigest(), now: new Date().toISOString() };
  });
  if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  const out = { now: raw.now, events: raw.events, imports: raw.imports, view: reduceView(raw.view), digest: reduceDigest(raw.digest) };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log('wrote', path.relative(process.cwd(), OUT), '| events', out.events.length, '| imports', out.imports.length,
    '| rotations', out.view.rotations.length, 'requests', out.view.requests.length, 'access', out.view.access.length);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

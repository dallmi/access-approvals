const { chromium } = require('playwright');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const http = require('http'); const fs = require('fs');
const FILE = path.join(ROOT, 'diagnostics/environment-check.html');
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, {'Content-Type':'text/html'}); r.end(fs.readFileSync(FILE)); }).listen(8765);
  const browser = await chromium.launch();
  const errors = [];
  // 1) file:// mode
  const p1 = await browser.newPage();
  p1.on('pageerror', e => errors.push('file: ' + e.message));
  await p1.goto('file://' + FILE); await p1.waitForTimeout(1500);
  console.log('--- file:// verdict:', await p1.$eval('#verdict', e => e.innerText));
  console.log(await p1.$eval('#t-env', e => e.innerText));
  // 2) http mode with OPFS standing in for the picked folder
  const p2 = await browser.newPage();
  p2.on('pageerror', e => errors.push('http: ' + e.message));
  await p2.addInitScript(() => { window.showDirectoryPicker = async () => navigator.storage.getDirectory(); });
  await p2.goto('http://localhost:8765/environment-check.html'); await p2.waitForTimeout(800);
  await p2.click('#btnConnect'); await p2.waitForTimeout(1500);
  // simulate another machine writing an event 3s ago
  await p2.evaluate(async () => {
    const root = await navigator.storage.getDirectory(); const d = await root.getDirectoryHandle('_diagnostics');
    const t = new Date(Date.now() - 3000); const name = `diag_${t.toISOString().replace(/[:.]/g,'-')}_colleague-pc_abc123.json`;
    const w = await (await d.getFileHandle(name, {create:true})).createWritable();
    await w.write(JSON.stringify({id:'abc123',label:'colleague-pc',writtenAt:t.toISOString()})); await w.close();
    const w2 = await (await d.getFileHandle('diag_x-conflict-LAPTOP.json', {create:true})).createWritable(); await w2.write('{}'); await w2.close();
  });
  await p2.waitForTimeout(5800);
  console.log('--- http verdict:', await p2.$eval('#verdict', e => e.innerText));
  console.log(await p2.$eval('#t-fs', e => e.innerText));
  console.log(await p2.$eval('#t-sync', e => e.innerText));
  await p2.click('#btnHeartbeat'); await p2.waitForTimeout(800);
  await p2.context().grantPermissions(['clipboard-read','clipboard-write'], {origin:'http://localhost:8765'});
  await p2.click('#btnCopy'); await p2.waitForTimeout(300);
  console.log('--- REPORT ---\n' + await p2.evaluate(() => navigator.clipboard.readText()));
  await p2.setViewportSize({width:1200,height:1500});
  await p2.screenshot({path:'shot.png', fullPage:true});
  // 3) reload: remembered folder
  await p2.reload(); await p2.waitForTimeout(1500);
  console.log('--- after reload:', await p2.$eval('#t-fs', e => e.innerText));
  await p2.click('#btnCleanup').catch(()=>{});
  console.log('ERRORS:', errors);
  await browser.close(); srv.close();
})();

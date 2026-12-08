const { chromium } = require('playwright');
const path = require('path'); const ROOT = path.join(__dirname, '..'); require('fs').mkdirSync(path.join(__dirname, 'output'), { recursive: true }); process.chdir(path.join(__dirname, 'output'));
const FILE = path.join(ROOT, 'diagnostics/environment-check.html');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('file://' + FILE); await p.waitForTimeout(800);
  await p.setInputFiles('#fileInput', ['sample-rotations.csv','sample-requests.json','sample-access.xlsx'].map(f => path.join(ROOT, 'samples', f)).concat(__filename));
  await p.waitForTimeout(1500);
  console.log(await p.$eval('#t-imp', e => e.innerText));
  await p.setViewportSize({width:1200,height:900});
  await (await p.$('#dropZone')).screenshot({path:'imp.png'});
  console.log('ERRORS', errs); await b.close();
})();

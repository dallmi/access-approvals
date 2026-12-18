// Go to a page. The main entries (Overview, Approvals, Audit report, Set-up) are in the navigation; every other page
// is behind "More". An open details panel covers the right end of the navigation: close it first, as a person would.
module.exports.nav = async (p, tab) => {
  if (await p.$('#drawer.open')) await p.click('[data-action=closeDrawer]');
  if (!(await p.$(`nav [data-tab=${tab}]`))) await p.click('nav [data-action=moreNav]');
  await p.click(`nav [data-tab=${tab}]`);
};

// The rows of an exported .xlsx (the tool writes it uncompressed), each as its cells joined by tabs.
module.exports.xlsxRows = file => {
  const xml = require('fs').readFileSync(file, 'utf8');
  const sheet = xml.slice(xml.indexOf('<sheetData>'), xml.indexOf('</sheetData>'));
  const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return [...sheet.matchAll(/<row [^>]*>(.*?)<\/row>/g)].map(r => [...r[1].matchAll(/<c [^>]*?(?:\/>|>(.*?)<\/c>)/g)]
    .map(c => un((c[1] || '').replace(/<[^>]+>/g, ''))).join('\t'));
};

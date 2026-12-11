// Go to a page. The main entries (Overview, Approvals, Audit report, Set-up) are in the navigation; every other page
// is behind "More". An open details panel covers the right end of the navigation: close it first, as a person would.
module.exports.nav = async (p, tab) => {
  if (await p.$('#drawer.open')) await p.click('[data-action=closeDrawer]');
  if (!(await p.$(`nav [data-tab=${tab}]`))) await p.click('nav [data-action=moreNav]');
  await p.click(`nav [data-tab=${tab}]`);
};

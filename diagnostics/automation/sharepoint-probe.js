/*
 * Automation check - SharePoint probe (browser console)
 * ------------------------------------------------------
 * Answers: how far can SharePoint lists be created and changed by script
 * from this machine, with this account, on this site?
 *
 * How to run
 *   1. Open the SharePoint site in Edge (any page of the site, e.g. Site contents).
 *   2. F12 -> Console. Paste this whole file, press Enter.
 *      (Edge may ask you to type "allow pasting" first - a browser safety prompt.)
 *   3. The read-only checks run at once. Nothing is created or changed.
 *   4. Optional write test (creates one list "ZZ_AutomationProbe_<time>", adds a
 *      column and an item, then moves the list to the site's recycle bin):
 *          await AAProbe.writeTest()
 *      Optional declarative test (same, via a site script; needs site owner):
 *          await AAProbe.siteScriptTest()
 *   5. Copy the report:  copy(AAProbe.report())   and paste it into
 *      a note or into the chat.
 *
 * Privacy
 *   - Uses only your own browser session against this site (SharePoint REST API).
 *   - Reads no tokens, passwords or secrets. The report holds no names, e-mail
 *     addresses or host names: only yes/no, counts and HTTP status codes.
 */
(function () {
  'use strict';

  const results = [];
  const started = new Date().toISOString();

  // ------------------------------------------------------------ site + http
  function siteUrl() {
    const ctx = window._spPageContextInfo;
    if (ctx && ctx.webAbsoluteUrl) return ctx.webAbsoluteUrl.replace(/\/$/, '');
    const m = location.pathname.match(/^\/(sites|teams)\/[^/]+/i);
    return location.origin + (m ? m[0] : '');
  }
  const SITE = siteUrl();

  let digest = null;
  async function getDigest() {
    if (digest) return digest;
    const r = await fetch(SITE + '/_api/contextinfo', {
      method: 'POST', credentials: 'include',
      headers: { Accept: 'application/json;odata=nometadata' },
    });
    if (!r.ok) throw httpError(r, 'contextinfo');
    digest = (await r.json()).FormDigestValue;
    return digest;
  }

  function httpError(r, what) {
    const e = new Error(what + ': HTTP ' + r.status);
    e.status = r.status;
    return e;
  }

  async function sp(method, path, body, extraHeaders) {
    const headers = Object.assign({ Accept: 'application/json;odata=nometadata' }, extraHeaders || {});
    const opts = { method: method === 'GET' ? 'GET' : 'POST', credentials: 'include', headers };
    if (method !== 'GET') {
      headers['X-RequestDigest'] = await getDigest();
      if (method !== 'POST') { headers['X-HTTP-Method'] = method; headers['IF-MATCH'] = '*'; }
      if (body !== undefined) {
        // verbose as soon as any part of the body carries __metadata (also nested, as in createfieldasxml)
        headers['Content-Type'] = JSON.stringify(body).indexOf('"__metadata"') >= 0 ? 'application/json;odata=verbose' : 'application/json;odata=nometadata';
        opts.body = JSON.stringify(body);
      }
    }
    const r = await fetch(SITE + path, opts);
    if (!r.ok) throw httpError(r, method + ' ' + path.split('?')[0]);
    const text = await r.text();
    return text ? JSON.parse(text) : {};
  }

  // ------------------------------------------------------------ reporting
  function record(id, label, outcome, detail) {
    const row = { id, label, outcome, detail: detail || '' };
    results.push(row);
    const mark = { PASS: 'PASS', FAIL: 'FAIL', INFO: 'INFO', SKIP: 'SKIP' }[outcome] || outcome;
    console.log('[' + mark + '] ' + label + (detail ? ' - ' + detail : ''));
    return row;
  }
  async function check(id, label, fn) {
    try {
      const out = await fn();
      return record(id, label, out && out.outcome ? out.outcome : 'PASS', out && out.detail);
    } catch (e) {
      return record(id, label, 'FAIL', e.status ? 'HTTP ' + e.status : String(e.message || e).slice(0, 120));
    }
  }

  // SP.PermissionKind values (bit = kind - 1) in EffectiveBasePermissions {High, Low}
  const PERM = { AddListItems: 2, EditListItems: 3, DeleteListItems: 4, ManageLists: 12, AddAndCustomizePages: 19, ManagePermissions: 26, ManageWeb: 31, UseRemoteAPIs: 38 };
  function hasPerm(mask, kind) {
    const bit = kind - 1;
    const word = bit < 32 ? Number(mask.Low) : Number(mask.High);
    return Math.floor(word / Math.pow(2, bit % 32)) % 2 === 1;
  }

  // ------------------------------------------------------------ read-only checks
  async function readChecks() {
    const isSp = /\.sharepoint\.com$/i.test(location.hostname) || !!window._spPageContextInfo;
    record('sp.host', 'Page is a SharePoint page', isSp ? 'PASS' : 'INFO', isSp ? '' : 'not a sharepoint.com host - results may not apply');

    await check('sp.rest', 'SharePoint REST reachable with the browser session', async () => {
      const w = await sp('GET', '/_api/web?$select=WebTemplate,Configuration');
      return { detail: 'site template ' + w.WebTemplate + '#' + w.Configuration + ' (GROUP = team site with M365 group, SITEPAGEPUBLISHING = communication site)' };
    });

    await check('sp.admin', 'Site collection admin', async () => {
      const u = await sp('GET', '/_api/web/currentuser?$select=IsSiteAdmin');
      return { outcome: 'INFO', detail: u.IsSiteAdmin ? 'yes' : 'no' };
    });

    await check('sp.perms', 'Effective permissions on the site', async () => {
      const p = await sp('GET', '/_api/web/effectivebasepermissions');
      const mask = p.EffectiveBasePermissions || p;
      const names = Object.keys(PERM).map(k => k + '=' + (hasPerm(mask, PERM[k]) ? 'yes' : 'no'));
      const canLists = hasPerm(mask, PERM.ManageLists);
      record('sp.perms.lists', 'May create lists (ManageLists)', canLists ? 'PASS' : 'FAIL', canLists ? '' : 'ask the site owner for Edit or Owner');
      record('sp.perms.script', 'Custom script allowed on this site (AddAndCustomizePages)', 'INFO',
        hasPerm(mask, PERM.AddAndCustomizePages) ? 'yes - .aspx/.html in libraries may render' : 'no - NoScript site; scripts only from the console or files opened locally');
      return { outcome: 'INFO', detail: names.join(', ') };
    });

    await check('sp.lists', 'Lists visible on the site', async () => {
      const r = await sp('GET', '/_api/web/lists?$filter=Hidden eq false&$select=Title&$top=500');
      const titles = (r.value || []).map(l => l.Title);
      const aa = titles.filter(t => /^AA_/.test(t));
      const probes = titles.filter(t => /^ZZ_AutomationProbe_/.test(t));
      return { outcome: 'INFO', detail: titles.length + ' lists; AA_* present: ' + (aa.length ? aa.join(' ') : 'none') + (probes.length ? '; leftover probe lists: ' + probes.length : '') };
    });

    await check('sp.digest', 'Write token (form digest) can be fetched', async () => {
      await getDigest();
    });

    await check('sp.designs', 'Site designs readable (declarative provisioning)', async () => {
      const r = await sp('POST', '/_api/Microsoft.SharePoint.Utilities.WebTemplateExtensions.SiteScriptUtility.GetSiteDesigns', {});
      return { outcome: 'INFO', detail: (r.value || []).length + ' site designs offered to you' };
    });

    await check('sp.listscript', 'A list schema can be exported as a site script (GetSiteScriptFromList)', async () => {
      const r = await sp('GET', "/_api/web/lists?$filter=Hidden eq false and BaseTemplate eq 100&$select=RootFolder/ServerRelativeUrl&$expand=RootFolder&$top=1");
      const first = (r.value || [])[0];
      if (!first) return { outcome: 'SKIP', detail: 'no custom list on this site to export' };
      const listUrl = location.origin + first.RootFolder.ServerRelativeUrl;
      const out = await sp('POST', '/_api/Microsoft.SharePoint.Utilities.WebTemplateExtensions.SiteScriptUtility.GetSiteScriptFromList', { listUrl });
      const json = typeof out.value === 'string' ? out.value : JSON.stringify(out);
      return { detail: 'site script JSON of ' + json.length + ' characters' };
    });
  }

  // ------------------------------------------------------------ write tests (opt-in)
  const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const lp = t => "/_api/web/lists/getbytitle('" + t.replace(/'/g, "''") + "')";

  async function writeTest() {
    const title = 'ZZ_AutomationProbe_' + stamp();
    console.log('Write test with list ' + title + ' (moved to the recycle bin at the end)');
    let created = false;
    await check('sp.w.list', 'Create a list via REST', async () => {
      await sp('POST', '/_api/web/lists', { __metadata: { type: 'SP.List' }, BaseTemplate: 100, Title: title, Description: 'Automation probe - safe to delete' });
      created = true;
    });
    if (!created) return report();
    await check('sp.w.field', 'Add a text column', async () => {
      await sp('POST', lp(title) + '/fields', { __metadata: { type: 'SP.FieldText' }, FieldTypeKind: 2, Title: 'ProbeText', StaticName: 'ProbeText' });
    });
    await check('sp.w.fieldxml', 'Add a choice column from schema XML (createfieldasxml)', async () => {
      const xml = '<Field Type="Choice" DisplayName="ProbeStatus" Name="ProbeStatus" Format="Dropdown"><CHOICES><CHOICE>Open</CHOICE><CHOICE>Done</CHOICE></CHOICES></Field>';
      await sp('POST', lp(title) + '/fields/createfieldasxml', { parameters: { __metadata: { type: 'SP.XmlSchemaFieldCreationInformation' }, SchemaXml: xml, Options: 0 } });
    });
    let itemId = null;
    await check('sp.w.item', 'Add an item', async () => {
      const meta = await sp('GET', lp(title) + '?$select=ListItemEntityTypeFullName');
      const it = await sp('POST', lp(title) + '/items', { __metadata: { type: meta.ListItemEntityTypeFullName }, Title: 'probe', ProbeText: 'hello' });
      itemId = it.Id || (it.d && it.d.Id) || null;
    });
    await check('sp.w.read', 'Read the item back', async () => {
      const r = await sp('GET', lp(title) + '/items?$select=Id,Title,ProbeText&$top=5');
      const ok = (r.value || []).some(x => x.ProbeText === 'hello');
      return { outcome: ok ? 'PASS' : 'FAIL', detail: ok ? '' : 'item not found' };
    });
    await check('sp.w.update', 'Update the item (MERGE)', async () => {
      if (!itemId) return { outcome: 'SKIP', detail: 'no item id' };
      const meta = await sp('GET', lp(title) + '?$select=ListItemEntityTypeFullName');
      await sp('MERGE', lp(title) + '/items(' + itemId + ')', { __metadata: { type: meta.ListItemEntityTypeFullName }, ProbeText: 'updated' });
    });
    await check('sp.w.recycle', 'Move the probe list to the recycle bin', async () => {
      try { await sp('POST', lp(title) + '/recycle'); }
      catch (e) { e.message = 'HTTP ' + e.status + ' - delete the list ' + title + ' by hand (Site contents)'; e.status = 0; throw e; }
    });
    return report();
  }

  async function siteScriptTest() {
    const title = 'ZZ_AutomationProbe_SS_' + stamp();
    const script = {
      $schema: 'https://developer.microsoft.com/json-schemas/sp/site-design-script-actions.schema.json',
      actions: [{ verb: 'createSPList', listName: title, templateType: 100, subactions: [
        { verb: 'setDescription', description: 'Automation probe (site script) - safe to delete' },
        { verb: 'addSPField', fieldType: 'Text', displayName: 'ProbeText', internalName: 'ProbeText', addToDefaultView: true },
      ] }],
      version: 1,
    };
    await check('sp.ss.apply', 'Apply a site script to this site (ExecuteTemplateScript)', async () => {
      const r = await sp('POST', '/_api/Microsoft.SharePoint.Utilities.WebTemplateExtensions.SiteScriptUtility.ExecuteTemplateScript',
        { script: JSON.stringify(script) });
      const steps = r.value || [];
      const failed = steps.filter(s => s.ErrorCode && s.ErrorCode !== 0);
      return { outcome: failed.length ? 'FAIL' : 'PASS', detail: steps.length + ' steps' + (failed.length ? ', failed: ' + failed.map(s => s.Title + ' (' + s.OutcomeText + ')').join('; ') : '') };
    });
    await check('sp.ss.recycle', 'Move the site-script probe list to the recycle bin', async () => {
      await sp('POST', lp(title) + '/recycle');
    });
    return report();
  }

  // ------------------------------------------------------------ report
  function report() {
    const lines = [
      '## SharePoint probe - ' + started.slice(0, 10),
      '',
      'Site: ' + new URL(SITE).pathname + ' (host left out)',
      'Browser: ' + (navigator.userAgentData && navigator.userAgentData.brands ? navigator.userAgentData.brands.map(b => b.brand).filter(b => !/Not/.test(b)).join(', ') : navigator.userAgent.split(' ').pop()),
      '',
      '| Check | Result | Detail |',
      '|---|---|---|',
    ].concat(results.map(r => '| ' + r.label + ' | ' + r.outcome + ' | ' + String(r.detail).replace(/\|/g, '/') + ' |'));
    return lines.join('\n');
  }

  window.AAProbe = { writeTest, siteScriptTest, report, results };
  window.AAProbe.ready = readChecks().then(() => {
    console.log('\nRead-only checks done. Optional: await AAProbe.writeTest()   |   await AAProbe.siteScriptTest()');
    console.log('Copy the report with: copy(AAProbe.report())');
    return report();
  });
})();

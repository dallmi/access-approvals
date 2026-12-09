// Automation check: runs the two console probes against small local stand-ins for the
// SharePoint REST API and the Dataverse Web API, read-only part and write tests.
// The stand-ins answer only what the probes ask; they prove the scripts' logic and
// request shapes, not what the real tenant allows.
const http = require('http'); const fs = require('fs'); const path = require('path');
const { chromium } = require('playwright');

const DIR = path.join(__dirname, '..', 'diagnostics', 'automation');
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failures++; };

function spServer(port, opts) {
  const st = { digest: 'D1', lists: {}, log: [] };
  const send = (r, code, obj) => { r.writeHead(code, { 'Content-Type': 'application/json;odata=nometadata' }); r.end(obj === undefined ? '' : JSON.stringify(obj)); };
  const srv = http.createServer((q, r) => {
    let body = ''; q.on('data', c => { body += c; }); q.on('end', () => {
      const u = new URL(q.url, 'http://x'); const p = decodeURIComponent(u.pathname);
      if (p === '/sites/t/SitePages/Home.aspx') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<script>window._spPageContextInfo={webAbsoluteUrl:location.origin+"/sites/t"}</script><p>site</p>'); }
      const api = p.replace(/^\/sites\/t\/_api\//, '');
      const method = q.headers['x-http-method'] || q.method;
      st.log.push(method + ' ' + api);
      if (q.method === 'POST' && api !== 'contextinfo' && q.headers['x-requestdigest'] !== st.digest) return send(r, 403, {});
      const b = body ? JSON.parse(body) : {};
      if (api === 'contextinfo') return send(r, 200, { FormDigestValue: st.digest });
      if (api === 'web') return send(r, 200, { WebTemplate: 'GROUP', Configuration: 0 });
      if (api === 'web/currentuser') return send(r, 200, { IsSiteAdmin: false });
      // Low word: AddListItems(2) EditListItems(3) DeleteListItems(4) ManageLists(12) -> bits 1,2,3,11; no AddAndCustomizePages (19)
      if (api === 'web/effectivebasepermissions') return send(r, 200, { High: '0', Low: String((1 << 1) | (1 << 2) | (1 << 3) | (opts.manageLists ? (1 << 11) : 0)) });
      if (api === 'web/lists' && method === 'GET') {
        const titles = Object.keys(st.lists).concat(['Documents', 'AA_Events']);
        if (u.searchParams.get('$expand')) return send(r, 200, { value: [{ RootFolder: { ServerRelativeUrl: '/sites/t/Lists/Existing' } }] });
        return send(r, 200, { value: titles.map(Title => ({ Title })) });
      }
      if (api === 'web/lists' && method === 'POST') {
        if (b.__metadata.type !== 'SP.List') return send(r, 400, {});
        st.lists[b.Title] = { fields: [], items: [], recycled: false }; return send(r, 201, { Title: b.Title });
      }
      if (/SiteScriptUtility\.GetSiteDesigns$/.test(api)) return send(r, 200, { value: [{}, {}] });
      if (/SiteScriptUtility\.GetSiteScriptFromList$/.test(api)) return send(r, 200, { value: JSON.stringify({ actions: [{ verb: 'createSPList', listName: b.listUrl }] }) });
      if (/SiteScriptUtility\.ExecuteTemplateScript$/.test(api)) {
        if (!opts.siteOwner) return send(r, 403, {});
        const s = JSON.parse(b.script); const a = s.actions[0];
        st.lists[a.listName] = { fields: ['ProbeText'], items: [], recycled: false };
        return send(r, 200, { value: [{ Title: 'Create list ' + a.listName, ErrorCode: 0, OutcomeText: null }, { Title: 'Add field', ErrorCode: 0 }] });
      }
      const m = api.match(/^web\/lists\/getbytitle\('([^']+)'\)(.*)$/);
      if (!m || !st.lists[m[1]]) return send(r, 404, {});
      const L = st.lists[m[1]]; const rest = m[2];
      if (rest === '') return send(r, 200, { ListItemEntityTypeFullName: 'SP.Data.XListItem' });
      if (rest === '/fields') { if (b.__metadata.type !== 'SP.FieldText') return send(r, 400, {}); L.fields.push(b.Title); return send(r, 201, {}); }
      if (rest === '/fields/createfieldasxml') { if (!/odata=verbose/.test(q.headers['content-type'] || '')) return send(r, 400, {}); const n = b.parameters.SchemaXml.match(/Name="(\w+)"/)[1]; L.fields.push(n); return send(r, 201, {}); }
      if (rest === '/items' && method === 'POST') { const it = Object.assign({ Id: L.items.length + 1 }, b); delete it.__metadata; L.items.push(it); return send(r, 201, it); }
      if (rest === '/items' && method === 'GET') return send(r, 200, { value: L.items });
      if (/^\/items\(\d+\)$/.test(rest) && method === 'MERGE') { const id = Number(rest.match(/\d+/)[0]); Object.assign(L.items.find(i => i.Id === id), b); return send(r, 204); }
      if (rest === '/recycle') { L.recycled = true; return send(r, 200, { value: 'guid' }); }
      return send(r, 400, {});
    });
  });
  return new Promise(res => srv.listen(port, () => res({ srv, st })));
}

function dvServer(port, opts) {
  const st = { flows: {}, log: [] };
  const srv = http.createServer((q, r) => {
    let body = ''; q.on('data', c => { body += c; }); q.on('end', () => {
      const u = new URL(q.url, 'http://x'); const p = decodeURIComponent(u.pathname);
      const send = (code, obj, h) => { r.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, h || {})); r.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (p === '/main.aspx') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<p>app</p>'); }
      const api = p.replace('/api/data/v9.2/', '');
      st.log.push(q.method + ' ' + api);
      if (q.headers['odata-version'] !== '4.0') return send(400, { error: { message: 'OData-Version missing' } });
      if (api === 'WhoAmI') return send(200, { UserId: 'u', OrganizationId: 'o' });
      if (api === 'workflows' && q.method === 'GET') return send(200, { value: [{ workflowid: 'a' }, { workflowid: 'b' }] });
      if (api === 'connectionreferences') return send(200, { value: [{ connectorid: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline' }, { connectorid: '/providers/Microsoft.PowerApps/apis/shared_approvals' }, { connectorid: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline' }] });
      if (api === 'solutions') return send(200, { value: [{ uniquename: 'x' }] });
      if (api === 'workflows' && q.method === 'POST') {
        if (!opts.maker) return send(403, { error: { message: 'Principal user is missing prvCreateWorkflow privilege' } });
        const b = JSON.parse(body); const cd = JSON.parse(b.clientdata);
        if (b.category !== 5 || !cd.properties.definition.triggers.manual) return send(400, { error: { message: 'bad flow' } });
        const id = '11111111-2222-3333-4444-555555555555'; st.flows[id] = { name: b.name, statecode: 0 };
        return send(204, undefined, { 'OData-EntityId': 'http://x/api/data/v9.2/workflows(' + id + ')' });
      }
      const m = api.match(/^workflows\(([0-9a-f-]{36})\)$/);
      if (m && q.method === 'PATCH') { st.flows[m[1]].statecode = JSON.parse(body).statecode; st.log.push('state=' + st.flows[m[1]].statecode); return send(204); }
      if (m && q.method === 'DELETE') { delete st.flows[m[1]]; return send(204); }
      return send(404, { error: { message: 'unknown ' + api } });
    });
  });
  return new Promise(res => srv.listen(port, () => res({ srv, st })));
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const paste = async (page, file) => page.evaluate(fs.readFileSync(path.join(DIR, file), 'utf8'));

  // ---------------------------------------------------------------- SharePoint, owner
  {
    const { srv, st } = await spServer(4610, { manageLists: true, siteOwner: true });
    const page = await browser.newPage(); page.on('pageerror', e => errors.push(String(e)));
    await page.goto('http://localhost:4610/sites/t/SitePages/Home.aspx');
    await paste(page, 'sharepoint-probe.js');
    const rep = await page.evaluate(() => window.AAProbe.ready);
    ok(/REST reachable .* \| PASS/.test(rep), 'SP: REST reachable');
    ok(/May create lists \(ManageLists\) \| PASS/.test(rep), 'SP: ManageLists decoded from the permission mask');
    ok(/AddAndCustomizePages\) \| INFO \| no - NoScript/.test(rep), 'SP: NoScript site detected');
    ok(/AA_\* present: AA_Events/.test(rep), 'SP: AA_ lists listed');
    ok(/2 site designs/.test(rep), 'SP: site designs counted');
    ok(/GetSiteScriptFromList\) \| PASS/.test(rep), 'SP: list schema export');
    ok(!st.log.some(l => /^POST web\/lists$/.test(l)), 'SP: read-only part creates nothing');
    const w = await page.evaluate(() => window.AAProbe.writeTest());
    const probe = Object.keys(st.lists).find(t => /^ZZ_AutomationProbe_\d{14}$/.test(t));
    ok(!!probe, 'SP write: probe list created');
    ok(probe && st.lists[probe].fields.join() === 'ProbeText,ProbeStatus', 'SP write: text column and XML choice column');
    ok(probe && st.lists[probe].items[0].ProbeText === 'updated', 'SP write: item added and updated');
    ok(probe && st.lists[probe].recycled, 'SP write: list moved to the recycle bin');
    ok(!/\| FAIL \|/.test(w), 'SP write: no failed step');
    const s = await page.evaluate(() => window.AAProbe.siteScriptTest());
    ok(/ExecuteTemplateScript\) \| PASS \| 2 steps/.test(s), 'SP site script applied');
    const ss = Object.keys(st.lists).find(t => /^ZZ_AutomationProbe_SS_/.test(t));
    ok(ss && st.lists[ss].recycled, 'SP site script list moved to the recycle bin');
    ok(!/localhost/.test(s), 'SP report leaves the host out');
    await page.close(); srv.close();
  }

  // ---------------------------------------------------------------- SharePoint, reader
  {
    const { srv, st } = await spServer(4611, { manageLists: false, siteOwner: false });
    const page = await browser.newPage(); page.on('pageerror', e => errors.push(String(e)));
    await page.goto('http://localhost:4611/sites/t/SitePages/Home.aspx');
    await paste(page, 'sharepoint-probe.js');
    const rep = await page.evaluate(() => window.AAProbe.ready);
    ok(/May create lists \(ManageLists\) \| FAIL \| ask the site owner/.test(rep), 'SP reader: missing right reported');
    const s = await page.evaluate(() => window.AAProbe.siteScriptTest());
    ok(/ExecuteTemplateScript\) \| FAIL \| HTTP 403/.test(s), 'SP reader: site script refused with 403');
    await page.close(); srv.close(); void st;
  }

  // ---------------------------------------------------------------- Dataverse, maker
  for (const maker of [true, false]) {
    const port = maker ? 4612 : 4613;
    const { srv, st } = await dvServer(port, { maker });
    const page = await browser.newPage(); page.on('pageerror', e => errors.push(String(e)));
    await page.goto('http://localhost:' + port + '/main.aspx');
    await page.evaluate(() => { window.AAFlowProbeOptions = { anyHost: true }; });
    await paste(page, 'dataverse-probe.js');
    const rep = await page.evaluate(() => window.AAFlowProbe.ready);
    ok(/WhoAmI\) \| PASS/.test(rep), 'DV: Web API reachable');
    ok(/shared_approvals: 1, shared_sharepointonline: 2/.test(rep), 'DV: connection references counted per connector');
    ok(!st.log.some(l => l.startsWith('POST')), 'DV: read-only part creates nothing');
    const w = await page.evaluate(() => window.AAFlowProbe.writeTest());
    if (maker) {
      ok(/category 5\) \| PASS/.test(w), 'DV maker: flow created');
      ok(st.log.includes('state=1') && st.log.includes('state=0'), 'DV maker: turned on and off');
      ok(Object.keys(st.flows).length === 0, 'DV maker: probe flow deleted');
    } else {
      ok(/category 5\) \| FAIL \| HTTP 403 - Principal user is missing prvCreateWorkflow/.test(w), 'DV non-maker: missing privilege reported with its message');
    }
    await page.close(); srv.close();
  }

  // ---------------------------------------------------------------- wrong host
  {
    const page = await browser.newPage();
    await page.setContent('<p>not dataverse</p>');
    await page.evaluate(fs.readFileSync(path.join(DIR, 'dataverse-probe.js'), 'utf8'));
    const rep = await page.evaluate(() => window.AAFlowProbe.ready);
    ok(/Page is a Dataverse address \| FAIL/.test(rep), 'DV: wrong page detected, nothing called');
    await page.close();
  }

  await browser.close();
  console.log('ERRORS: ' + (errors.length ? errors.join(' | ') : 'none'));
  process.exit(failures || errors.length ? 1 : 0);
})();

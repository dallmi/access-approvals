/*
 * Automation check - Dataverse probe for Power Automate (browser console)
 * ------------------------------------------------------------------------
 * Answers: can cloud flows be created by script in this environment, through
 * the supported route (Dataverse Web API, table "workflow", category 5)?
 *
 * Microsoft documents this route in "Work with cloud flows using code". The
 * older API at api.flow.microsoft.com is not supported by Microsoft and is
 * deliberately not used here.
 *
 * Only works if the Power Automate environment has a Dataverse database.
 *
 * How to run
 *   1. Find the environment's Dataverse address: make.powerautomate.com ->
 *      gear icon (top right) -> Session details -> "Instance url"
 *      (looks like https://<name>.crm<N>.dynamics.com). No instance url = no
 *      Dataverse = this probe does not apply (note that in RESULTS.md).
 *   2. Open that address in Edge and sign in. Any page of it is fine.
 *   3. F12 -> Console. Paste this whole file, press Enter.
 *   4. The read-only checks run at once. Nothing is created or changed.
 *   5. Optional write test (creates a flow "ZZ Automation probe <time>" with a
 *      manual trigger and one Compose step, turns it on and off, deletes it):
 *          await AAFlowProbe.writeTest()
 *   6. Copy the report:  copy(AAFlowProbe.report())
 *
 * Privacy
 *   - Uses only your own browser session on this Dataverse address.
 *   - Reads no tokens, passwords or secrets. The report holds no names, ids,
 *     e-mail addresses or host names: only yes/no, counts and HTTP status codes.
 */
(function () {
  'use strict';

  const API = location.origin + '/api/data/v9.2/';
  const results = [];
  const started = new Date().toISOString();

  function httpError(r, what, body) {
    let msg = '';
    try { msg = JSON.parse(body).error.message; } catch (e) { /* not JSON */ }
    const err = new Error(what + ': HTTP ' + r.status + (msg ? ' - ' + msg.slice(0, 160) : ''));
    err.status = r.status;
    err.short = 'HTTP ' + r.status + (msg ? ' - ' + msg.slice(0, 160) : '');
    return err;
  }

  async function dv(method, path, body) {
    const headers = { Accept: 'application/json', 'OData-MaxVersion': '4.0', 'OData-Version': '4.0' };
    const opts = { method, credentials: 'include', headers };
    if (body !== undefined) { headers['Content-Type'] = 'application/json; charset=utf-8'; opts.body = JSON.stringify(body); }
    const r = await fetch(API + path, opts);
    const text = await r.text();
    if (!r.ok) throw httpError(r, method + ' ' + path.split('?')[0], text);
    return { json: text ? JSON.parse(text) : {}, headers: r.headers };
  }

  function record(id, label, outcome, detail) {
    results.push({ id, label, outcome, detail: detail || '' });
    console.log('[' + outcome + '] ' + label + (detail ? ' - ' + detail : ''));
  }
  async function check(id, label, fn) {
    try {
      const out = await fn();
      record(id, label, out && out.outcome ? out.outcome : 'PASS', out && out.detail);
      return true;
    } catch (e) {
      record(id, label, 'FAIL', e.short || String(e.message || e).slice(0, 160));
      return false;
    }
  }

  // ------------------------------------------------------------ read-only checks
  async function readChecks() {
    const isDv = /\.dynamics\.com$/i.test(location.hostname) || !!(window.AAFlowProbeOptions && window.AAFlowProbeOptions.anyHost);
    record('dv.host', 'Page is a Dataverse address', isDv ? 'PASS' : 'FAIL',
      isDv ? '' : 'open the Instance url from Session details, then paste again');
    if (!isDv) return;

    const ok = await check('dv.whoami', 'Dataverse Web API reachable with the browser session (WhoAmI)', async () => {
      await dv('GET', 'WhoAmI');
    });
    if (!ok) return;

    await check('dv.flows', 'Cloud flows visible in this environment (solution-aware)', async () => {
      const r = await dv('GET', 'workflows?$select=workflowid&$filter=category eq 5&$top=200');
      return { outcome: 'INFO', detail: r.json.value.length + (r.json.value.length === 200 ? '+' : '') };
    });

    await check('dv.connrefs', 'Connection references (connector: count)', async () => {
      const r = await dv('GET', 'connectionreferences?$select=connectorid&$top=500');
      const counts = {};
      r.json.value.forEach(c => { const k = String(c.connectorid || '').split('/').pop() || '?'; counts[k] = (counts[k] || 0) + 1; });
      const keys = Object.keys(counts).sort();
      return { outcome: 'INFO', detail: keys.length ? keys.map(k => k + ': ' + counts[k]).join(', ') : 'none' };
    });

    await check('dv.solutions', 'Unmanaged solutions visible (place for solution-aware flows)', async () => {
      const r = await dv('GET', 'solutions?$select=uniquename&$filter=isvisible eq true and ismanaged eq false&$top=200');
      return { outcome: 'INFO', detail: String(r.json.value.length) };
    });
  }

  // ------------------------------------------------------------ write test (opt-in)
  function clientdata() {
    return JSON.stringify({
      properties: {
        connectionReferences: {},
        definition: {
          $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
          contentVersion: '1.0.0.0',
          parameters: {
            $connections: { defaultValue: {}, type: 'Object' },
            $authentication: { defaultValue: {}, type: 'SecureObject' },
          },
          triggers: { manual: { type: 'Request', kind: 'Button', inputs: { schema: { type: 'object', properties: {}, required: [] } } } },
          actions: { Compose_probe: { runAfter: {}, type: 'Compose', inputs: 'automation probe' } },
        },
      },
      schemaVersion: '1.0.0.0',
    });
  }

  async function writeTest() {
    const name = 'ZZ Automation probe ' + new Date().toISOString().slice(0, 16).replace('T', ' ');
    console.log('Write test with flow "' + name + '" (deleted at the end)');
    let id = null;
    await check('dv.w.create', 'Create a cloud flow by script (POST workflows, category 5)', async () => {
      const r = await dv('POST', 'workflows', { category: 5, type: 1, primaryentity: 'none', name, description: 'Automation probe - safe to delete', clientdata: clientdata() });
      const loc = r.headers.get('OData-EntityId') || '';
      id = (loc.match(/\(([0-9a-f-]{36})\)/i) || [])[1] || null;
      return { detail: id ? 'created as draft (off)' : 'created, but no id returned' };
    });
    if (!id) return report();
    await check('dv.w.on', 'Turn the flow on (statecode 1)', async () => {
      await dv('PATCH', 'workflows(' + id + ')', { statecode: 1, statuscode: 2 });
    });
    await check('dv.w.off', 'Turn the flow off again', async () => {
      await dv('PATCH', 'workflows(' + id + ')', { statecode: 0, statuscode: 1 });
    });
    await check('dv.w.delete', 'Delete the probe flow', async () => {
      await dv('DELETE', 'workflows(' + id + ')');
    });
    return report();
  }

  function report() {
    return [
      '## Dataverse probe - ' + started.slice(0, 10),
      '',
      '| Check | Result | Detail |',
      '|---|---|---|',
    ].concat(results.map(r => '| ' + r.label + ' | ' + r.outcome + ' | ' + String(r.detail).replace(/\|/g, '/') + ' |')).join('\n');
  }

  window.AAFlowProbe = { writeTest, report, results };
  window.AAFlowProbe.ready = readChecks().then(() => {
    console.log('\nRead-only checks done. Optional: await AAFlowProbe.writeTest()');
    console.log('Copy the report with: copy(AAFlowProbe.report())');
    return report();
  });
})();

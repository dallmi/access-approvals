// Minimal SharePoint REST imitation: only the endpoints the ListStore uses, with the same rules
// (form digest on POST, __metadata type must match the list, odata=nometadata responses, paging).
const http = require('http'); const fs = require('fs');
module.exports = function start(port, appFile) {
  const SITE = '/sites/aa';
  const users = { alice: { Title: 'Anna Keller', Email: 'anna@example.com' }, bob: { Title: 'Ben Roth', Email: 'ben@example.com' } };
  const st = { digest: 'D1', lists: {}, log: [] };
  const entity = t => 'SP.Data.' + t.replace(/_/g, '_x005f_') + 'ListItem';
  const send = (r, code, obj, raw) => { r.writeHead(code, { 'Content-Type': raw ? 'application/octet-stream' : 'application/json;odata=nometadata' }); r.end(raw ? obj : JSON.stringify(obj)); };
  const err = (r, code, msg) => send(r, code, { 'odata.error': { message: { value: msg } } });
  const srv = http.createServer((q, r) => {
    let body = []; q.on('data', c => body.push(c)); q.on('end', () => {
      body = Buffer.concat(body).toString('utf8');
      const u = new URL(q.url, 'http://x'); const path = decodeURIComponent(u.pathname);
      const user = users[(q.headers.cookie || '').match(/user=(\w+)/)?.[1] || 'alice'];
      if (path === SITE + '/SiteAssets/access-approvals.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(fs.readFileSync(appFile)); }
      if (path === '/__state') return send(r, 200, st);
      if (path === '/__rotate') { st.digest = 'D' + (Number(st.digest.slice(1)) + 1); return send(r, 200, { digest: st.digest }); }
      if (!path.startsWith(SITE + '/_api/')) { r.writeHead(404); return r.end(); }
      const p = path.slice((SITE + '/_api/').length);
      let method = q.method; if (method === 'POST' && q.headers['x-http-method']) method = q.headers['x-http-method'];
      st.log.push(method + ' ' + p + u.search);
      if (q.method === 'POST' && p !== 'contextinfo' && q.headers['x-requestdigest'] !== st.digest) return err(r, 403, 'The security validation for this page is invalid.');
      if (p === 'contextinfo') return send(r, 200, { FormDigestTimeoutSeconds: 1800, FormDigestValue: st.digest, WebFullUrl: 'http://localhost:' + port + SITE });
      if (p === 'web') return send(r, 200, { Title: 'Social Media Team', Url: 'http://localhost:' + port + SITE });
      if (p === 'web/currentuser') return send(r, 200, user);
      if (p === 'web/lists' && method === 'POST') {
        const b = JSON.parse(body); if (b.__metadata?.type !== 'SP.List') return err(r, 400, 'bad type');
        if (st.lists[b.Title]) return err(r, 409, 'exists');
        st.lists[b.Title] = { entity: entity(b.Title), fields: ['Title', 'Id', 'Created', 'Author', 'Attachments'], items: [], next: 1 };
        return send(r, 201, { Title: b.Title });
      }
      const m = p.match(/^web\/lists\/getbytitle\('([^']+)'\)(.*)$/i); if (!m) return err(r, 400, 'unknown ' + p);
      const L = st.lists[m[1]]; if (!L) return err(r, 404, 'List does not exist.');
      const rest = m[2];
      if (rest === '') return send(r, 200, { ListItemEntityTypeFullName: L.entity });
      if (rest === '/fields') {
        if (method === 'GET') return send(r, 200, { value: L.fields.map(f => ({ InternalName: f })) });
        const b = JSON.parse(body); if (!/^SP\.Field/.test(b.__metadata?.type)) return err(r, 400, 'bad field');
        L.fields.push(b.Title); return send(r, 201, { InternalName: b.Title });
      }
      if (rest === '/items' && method === 'POST') {
        const b = JSON.parse(body); if (b.__metadata?.type !== L.entity) return err(r, 400, 'type mismatch ' + b.__metadata?.type);
        for (const k of Object.keys(b)) if (k !== '__metadata' && !L.fields.includes(k)) return err(r, 400, `Column '${k}' does not exist.`);
        const it = { ...b, Id: L.next++, Created: new Date().toISOString(), Author: { Title: user.Title, EMail: user.Email }, att: {} }; delete it.__metadata;
        L.items.push(it); return send(r, 201, { Id: it.Id });
      }
      if (rest === '/items' && method === 'GET') {
        let its = L.items.slice();
        const f = u.searchParams.get('$filter') || '';
        let mm; if ((mm = f.match(/^Id gt (\d+)$/))) its = its.filter(i => i.Id > Number(mm[1]));
        else if ((mm = f.match(/^Title eq '(.*)'$/))) its = its.filter(i => i.Title === mm[1]);
        const skip = Number(u.searchParams.get('$skiptoken') || 0);
        const top = Math.min(Number(u.searchParams.get('$top') || 100), 4); // small pages to exercise paging
        const page = its.slice(skip, skip + top);
        const out = { value: page.map(i => { const o = { ...i, Attachments: Object.keys(i.att).length > 0 }; delete o.att; if (!/Author/.test(u.searchParams.get('$expand') || '')) delete o.Author; return o; }) };
        if (skip + top < its.length) { const n = new URL(q.url, 'http://localhost:' + port); n.searchParams.set('$skiptoken', skip + top); out['odata.nextLink'] = n.toString(); }
        return send(r, 200, out);
      }
      const a = rest.match(/^\/items\((\d+)\)\/AttachmentFiles(?:\/add\(FileName='([^']+)'\)|\('([^']+)'\)(\/\$value)?)$/);
      if (a) {
        const it = L.items.find(i => i.Id === Number(a[1])); if (!it) return err(r, 404, 'Item does not exist');
        if (a[2]) { if (it.att[a[2]]) return err(r, 409, 'exists'); it.att[a[2]] = body; return send(r, 200, { FileName: a[2] }); }
        const name = a[3];
        if (method === 'GET' && a[4]) return it.att[name] == null ? err(r, 404, 'File Not Found.') : send(r, 200, it.att[name], true);
        if (method === 'PUT' && a[4]) { if (it.att[name] == null) return err(r, 404, 'File Not Found.'); it.att[name] = body; return send(r, 204, {}); }
        if (method === 'DELETE') { delete it.att[name]; return send(r, 200, {}); }
      }
      return err(r, 400, 'unhandled ' + method + ' ' + p);
    });
  }).listen(port);
  return { srv, st, entity };
};

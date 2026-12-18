/* =========================================================================
   Storage: demo (memory) or shared folder (File System Access API)
   ========================================================================= */
const kv = (() => {
  let dbp;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('access-approvals', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const q = fn(d.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
  return { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)), del: k => tx('readwrite', s => s.delete(k)) };
})();

class DemoStore {
  constructor() { this.mode = 'demo'; this.identity = 'demo'; this.label = 'Demo data'; this.seed = buildDemo(); this.done = false; this.unexpected = 0; }
  async loadNew() { if (this.done) return { events: [], imports: [], stamps: {} }; this.done = true; return { ...this.seed, stamps: {} }; }
  async writeEvent() {} async writeImport() {} async writeDigest() {}
}
const NAME_RE = /^\d{4}-\d{2}-\d{2}T[\d-]+Z_[a-z0-9-]+_[a-z0-9]+\.json$/;
class FolderStore {
  constructor(root) { this.root = root; this.mode = 'folder'; this.identity = 'stamp'; this.shared = true; this.label = root.name; this.cache = new Map(); this.stampSeen = new Map(); this.unexpected = 0; }
  async dir(path, create = true) { let d = this.root; for (const p of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(p, { create }); return d; }
  async readNew(dh, prefix, out) {
    for await (const [name, h] of dh.entries()) {
      if (h.kind !== 'file') continue;
      const key = prefix + name;
      if (this.cache.has(key)) continue;
      if (!NAME_RE.test(name)) { this.cache.set(key, null); this.unexpected++; continue; }
      // _file: the real file name (events and imports), never persisted; a stamp is bound to it
      try { const j = JSON.parse(await (await h.getFile()).text()); if (j && typeof j === 'object') j._file = name; this.cache.set(key, j); out.push(j); }
      catch { /* not fully synced yet; retried on next poll */ }
    }
  }
  // stamps/<eventId>.json are written by the identity stamp flow and overwritten on every change: re-read a file
  // whenever its lastModified moves. Returns only the stamps that are new or changed. No stamps/ folder = no stamps.
  // stamps/_bootstrap.json (first admins, written by the site owner) comes back as `_bootstrap`; replay checks its form.
  // stamps/import-<importId>.json (the same flow, for files in imports/) come back as `import-<importId>`: no
  // collision with event ids, which never contain "-".
  async readStamps() {
    const out = {};
    let dh;
    try { dh = await this.dir('stamps', false); } catch { return out; }
    for await (const [name, h] of dh.entries()) {
      if (h.kind !== 'file' || !/^[A-Za-z0-9_-]+\.json$/.test(name)) continue;
      try {
        const f = await h.getFile();
        if (this.stampSeen.get(name) === f.lastModified) continue;
        const j = JSON.parse(await f.text());
        // the site owner's list of first admins (spec 5.5, R8); event ids never start with "_"
        if (name === '_bootstrap.json') { this.stampSeen.set(name, f.lastModified); out._bootstrap = j; continue; }
        const imp = name.startsWith('import-'), id = imp ? name.slice(7, -5) : name.slice(0, -5);
        if (!j || j.eventId !== id || (imp && !/^[a-z0-9]+$/.test(id))) { this.stampSeen.set(name, f.lastModified); this.unexpected++; continue; }
        this.stampSeen.set(name, f.lastModified); out[imp ? 'import-' + id : id] = j;
      } catch { /* not fully synced yet; retried on next poll */ }
    }
    return out;
  }
  async loadNew() {
    const events = [], imports = [];
    await this.readNew(await this.dir('events'), 'events/', events);
    const imp = await this.dir('imports');
    for await (const [n, h] of imp.entries()) if (h.kind === 'directory') await this.readNew(h, 'imports/' + n + '/', imports);
    return { events, imports, stamps: await this.readStamps(), flowLog: await this.readFlowLog() };
  }
  // The send log of the reminder flows that read the exports folder (core/flowlog.js); written by the flows,
  // overwritten on every run. Returned only when one of the two files changed, else undefined.
  async readFlowLog() {
    let dh;
    try { dh = await this.dir('state', false); } catch { return undefined; }
    const out = {}, seen = this.flowSeen = this.flowSeen || {};
    let changed = false;
    for (const [k, name] of [['live', 'password-reminder-log.json'], ['test', 'password-reminder-log-test.json'], ['admins', 'access-admins.json']]) {
      try {
        const f = await (await dh.getFileHandle(name)).getFile();
        if (seen[k] && seen[k].stamp === f.lastModified) { out[k] = seen[k].runs; continue; }
        const runs = JSON.parse(await f.text());
        seen[k] = { stamp: f.lastModified, runs: k === 'admins' ? (runs && typeof runs === 'object' ? runs : null) : Array.isArray(runs) ? runs : [] };
        out[k] = seen[k].runs; changed = true;
      } catch (e) {
        if (e && e.name === 'NotFoundError') { if (seen[k]) { delete seen[k]; changed = true; } }
        else if (seen[k]) out[k] = seen[k].runs;   // being written or not fully synced: keep the last good copy
      }
    }
    return changed ? out : undefined;
  }
  fileName(by, id) { return `${new Date().toISOString().replace(/[:.]/g, '-')}_${slug(by)}_${id}.json`; }
  async write(path, name, obj) {
    const d = await this.dir(path);
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(JSON.stringify(obj, null, 1)); await w.close();
    this.cache.set(path + '/' + name, obj);
  }
  async writeEvent(e) { const name = this.fileName(e.by, e.id); await this.write('events', name, e); e._file = name; }  // _file after the write: never persisted
  async writeImport(i) { const name = this.fileName(i.importedBy, i.id); await this.write('imports/' + i.sourceId, name, i); i._file = name; }  // _file after the write: never persisted
  async writeDigest(d) {
    const w = await (await (await this.dir('state')).getFileHandle('digest.json', { create: true })).createWritable();
    await w.write(JSON.stringify(d, null, 1)); await w.close();
  }
  async readWorkspace() { try { return JSON.parse(await (await (await this.root.getFileHandle('workspace.json')).getFile()).text()); } catch { return null; } }
  // Does the folder already hold event files? Then it is an existing workspace (e.g. workspace.json not synced yet).
  async hasEvents() {
    let dh;
    try { dh = await this.dir('events', false); } catch { return false; }
    for await (const [, h] of dh.entries()) if (h.kind === 'file') return true;
    return false;
  }
  // Creates the folders that are still missing and workspace.json. For a truly new workspace (no event files; the
  // site owner may already have created the empty folders) the caller (openFolder) then emits `workspace_initialized`
  // as its first event. It is a marker only: in folder mode the first admins come from stamps/_bootstrap.json (R8).
  async initWorkspace() {
    for (const p of ['events', 'imports', 'state', 'stamps']) await this.dir(p);
    const w = await (await this.root.getFileHandle('workspace.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ app: 'access-approvals', version: 1, createdAt: new Date().toISOString() }, null, 1)); await w.close();
  }
}

/* ---------- SharePoint lists (only when SharePoint itself serves this page) ----------
   Same event log as the folder, stored as list items instead of files:
   AA_Events  one item per event (append-only), Payload = JSON
   AA_Imports one item per import, records as attachment import.json
   AA_State   item "digest", attachment digest.json (read by the reminder flow)
   The browser sends the user's SharePoint sign-in; nothing else is needed. */
const SP_LISTS = {
  events: { title: 'AA_Events', desc: 'Access Approvals event log. Written by the tool — do not edit items by hand.', fields: [['EventType', 2], ['ItemKey', 2], ['EventAt', 2], ['EventBy', 2], ['Payload', 3]] },
  imports: { title: 'AA_Imports', desc: 'Access Approvals imports. Records are in the attachment import.json.', fields: [['SourceId', 2], ['SourceName', 2], ['SourceKind', 2], ['FileName', 2], ['RecordCount', 9], ['ImportedAt', 2], ['ImportedBy', 2]] },
  state: { title: 'AA_State', desc: 'Access Approvals digest for the reminder flow (attachment digest.json).', fields: [] }
};
const SP_NOMETA = 'application/json;odata=nometadata', SP_VERBOSE = 'application/json;odata=verbose';
const spSiteGuess = () => {
  const m = location.pathname.match(/^\/(sites|teams)\/[^/]+/i);
  return /^https?:$/.test(location.protocol) ? location.origin + (m ? m[0] : '') : '';
};
class ListStore {
  constructor(siteUrl) {
    this.site = String(siteUrl).trim().replace(/\/+$/, ''); this.mode = 'lists'; this.identity = 'author'; this.shared = true; this.label = this.site;
    this.last = { events: 0, imports: 0 }; this.seen = new Set(); this.types = {}; this.digest = null; this.state = null; this.user = null; this.unexpected = 0;
  }
  url(p) { return /^https?:/i.test(p) ? p : this.site + '/_api/' + p; }
  async formDigest(force) {
    if (!force && this.digest && Date.now() < this.digest.until) return this.digest.value;
    const r = await fetch(this.url('contextinfo'), { method: 'POST', headers: { Accept: SP_NOMETA }, credentials: 'include' });
    if (!r.ok) throw spErr(r.status, 'no write token');
    const j = await r.json(), c = j.d ? j.d.GetContextWebInformation : j;
    this.digest = { value: c.FormDigestValue, until: Date.now() + Math.max(60, (c.FormDigestTimeoutSeconds || 1800) - 120) * 1000 };
    return this.digest.value;
  }
  async req(path, o = {}) {
    const method = o.method || 'GET', headers = { Accept: SP_NOMETA, ...(o.headers || {}) };
    if (method !== 'GET') headers['X-RequestDigest'] = await this.formDigest(o.retried);
    const r = await fetch(this.url(path), { method, headers, body: o.body, credentials: 'include' });
    if (r.status === 403 && method !== 'GET' && !o.retried) return this.req(path, { ...o, retried: true }); // expired write token
    const t = await r.text();
    if (!r.ok) throw spErr(r.status, spMsg(t));
    if (o.raw) return t;
    return t ? JSON.parse(t) : null;
  }
  list(k) { return `web/lists/getbytitle('${SP_LISTS[k].title}')`; }
  async add(k, fields) {
    const j = await this.req(`${this.list(k)}/items`, { method: 'POST', headers: { 'Content-Type': SP_VERBOSE }, body: JSON.stringify({ __metadata: { type: this.types[k] }, ...fields }) });
    return j.Id != null ? j.Id : j.d.Id;
  }
  async items(k, query, afterId) {
    const out = [];
    let next = `${this.list(k)}/items?${query}&$filter=Id gt ${afterId}&$orderby=Id&$top=500`;
    while (next) {
      const j = await this.req(next), d = j.d || j;
      out.push(...(d.results || d.value || []));
      next = j['odata.nextLink'] || j['@odata.nextLink'] || d.__next || null;
    }
    return out;
  }
  /* Returns what is missing: [{ key, list: true|false, fields: [...] }] */
  async connect() {
    const web = await this.req('web?$select=Title,Url');
    if (web.Url) this.site = web.Url.replace(/\/+$/, '');
    this.label = web.Title || this.site;
    this.user = await this.req('web/currentuser?$select=Title,Email');
    await this.formDigest(true);
    const plan = [];
    for (const k of Object.keys(SP_LISTS)) {
      try {
        const l = await this.req(`${this.list(k)}?$select=ListItemEntityTypeFullName`);
        this.types[k] = l.ListItemEntityTypeFullName;
        const have = new Set(((await this.req(`${this.list(k)}/fields?$select=InternalName`)).value || []).map(f => f.InternalName));
        const fields = SP_LISTS[k].fields.filter(([n]) => !have.has(n));
        if (fields.length) plan.push({ key: k, list: false, fields });
      } catch (e) { if (e.status === 404) plan.push({ key: k, list: true, fields: SP_LISTS[k].fields }); else throw e; }
    }
    return plan;
  }
  async provision(plan) {
    for (const p of plan) {
      const L = SP_LISTS[p.key];
      if (p.list) await this.req('web/lists', { method: 'POST', headers: { 'Content-Type': SP_VERBOSE }, body: JSON.stringify({ __metadata: { type: 'SP.List' }, Title: L.title, Description: L.desc, BaseTemplate: 100, EnableAttachments: true }) });
      for (const [name, kind] of p.fields) {
        const f = kind === 3 ? { __metadata: { type: 'SP.FieldMultiLineText' }, Title: name, FieldTypeKind: 3, RichText: false, NumberOfLines: 6 } : { __metadata: { type: 'SP.Field' }, Title: name, FieldTypeKind: kind };
        await this.req(`${this.list(p.key)}/fields`, { method: 'POST', headers: { 'Content-Type': SP_VERBOSE }, body: JSON.stringify(f) });
      }
      this.types[p.key] = (await this.req(`${this.list(p.key)}?$select=ListItemEntityTypeFullName`)).ListItemEntityTypeFullName;
    }
  }
  async loadNew() {
    const events = [], imports = [];
    for (const it of await this.items('events', '$select=Id,Title,Created,EventType,EventAt,EventBy,Payload,Author/Title,Author/EMail&$expand=Author', this.last.events)) {
      this.last.events = Math.max(this.last.events, it.Id);
      if (this.seen.has(it.Title)) continue;
      let payload;
      try { payload = JSON.parse(it.Payload || 'null'); } catch { payload = null; }
      if (!it.EventType || !payload || typeof payload !== 'object') { this.unexpected++; continue; }
      const id = it.Title || 'sp-' + it.Id;
      this.seen.add(id);
      events.push({ id, type: it.EventType, at: it.EventAt || it.Created, by: it.EventBy || (it.Author && it.Author.Title) || 'unknown', payload, account: it.Author ? it.Author.EMail || '' : '' });  // the sign-in is the e-mail only: no e-mail = not verified
    }
    // Imports: item first, attachment second. An item without attachment is still being written: wait for it (up to 10 min).
    const rows = await this.items('imports', '$select=Id,Title,Created,Attachments,Author/EMail&$expand=Author', this.last.imports);
    let blocked = false;
    const advance = id => { if (!blocked) this.last.imports = Math.max(this.last.imports, id); };
    const todo = [];
    for (const it of rows) {
      if (this.seen.has(it.Title)) { advance(it.Id); continue; }
      if (!it.Attachments) {
        if (Date.now() - Date.parse(it.Created) < 600000) blocked = true; else { this.unexpected++; advance(it.Id); }
        continue;
      }
      todo.push(it); advance(it.Id);
    }
    for (let i = 0; i < todo.length; i += 6) {
      const got = await Promise.all(todo.slice(i, i + 6).map(it => this.req(`${this.list('imports')}/items(${it.Id})/AttachmentFiles('import.json')/$value`, { raw: true }).then(t => [it, JSON.parse(t)], () => [it, null])));
      for (const [it, j] of got) {
        // account: the list author's e-mail (the importer, R12), never taken from the attachment
        if (j && j.id && Array.isArray(j.records)) { this.seen.add(it.Title); j.account = it.Author ? it.Author.EMail || '' : ''; imports.push(j); }
        else { this.last.imports = Math.min(this.last.imports, it.Id - 1); } // retry on next poll
      }
    }
    return { events, imports, stamps: {} };
  }
  async writeEvent(e) {
    const payload = JSON.stringify(e.payload);
    if (payload.length > 60000) throw new Error('Entry too large for a list item');
    this.seen.add(e.id);
    try {
      e.account = this.user ? this.user.Email || '' : '';
      await this.add('events', { Title: e.id, EventType: e.type, ItemKey: String((e.payload && (e.payload.itemKey || e.payload.id)) || '').slice(0, 255), EventAt: e.at, EventBy: e.by, Payload: payload });
    } catch (err) { this.seen.delete(e.id); throw err; }
  }
  async writeImport(i) {
    this.seen.add(i.id);
    try {
      const id = await this.add('imports', { Title: i.id, SourceId: i.sourceId, SourceName: (i.sourceName || '').slice(0, 255), SourceKind: i.kind || '', FileName: (i.fileName || '').slice(0, 255), RecordCount: i.rowCount, ImportedAt: i.importedAt, ImportedBy: i.importedBy });
      await this.req(`${this.list('imports')}/items(${id})/AttachmentFiles/add(FileName='import.json')`, { method: 'POST', body: JSON.stringify(i) });
      i.account = this.user ? this.user.Email || '' : '';  // after the attachment: not persisted
    } catch (err) { this.seen.delete(i.id); throw err; }
  }
  async writeDigest(d) {
    const L = this.list('state'), body = JSON.stringify(d, null, 1);
    if (!this.state) {
      const it = ((await this.req(`${L}/items?$select=Id,Attachments&$filter=Title eq 'digest'&$orderby=Id&$top=1`)).value || [])[0];
      this.state = it ? { id: it.Id, has: !!it.Attachments } : { id: await this.add('state', { Title: 'digest' }), has: false };
    }
    const att = `${L}/items(${this.state.id})/AttachmentFiles`;
    if (this.state.has) {
      try { await this.req(`${att}('digest.json')/$value`, { method: 'POST', headers: { 'X-HTTP-Method': 'PUT' }, body }); return; }
      catch { await this.req(`${att}('digest.json')`, { method: 'POST', headers: { 'X-HTTP-Method': 'DELETE' } }).catch(() => {}); }
    }
    await this.req(`${att}/add(FileName='digest.json')`, { method: 'POST', body });
    this.state.has = true;
  }
}
function spErr(status, msg) { const e = new Error(`SharePoint ${status}${msg ? ': ' + msg : ''}`); e.status = status; return e; }
function spMsg(t) { try { const j = JSON.parse(t); const m = j['odata.error'] || j.error; return (m && (m.message && (m.message.value || m.message))) || ''; } catch { return ''; } }


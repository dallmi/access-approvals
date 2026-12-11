import { DEFAULT_SETTINGS, norm, list, isoTime, codeOrder } from './util.js';
import { defineWorkflow, migrateRole, defVersionAt, approvalModeOf } from './workflows.js';
import { cleanRecipientEntries, cleanGroupMembers } from './recipients.js';
import { resolveIdentity } from './identity.js';
import { itemKey, importOrder, recordList, sourceWorkflow } from './access.js';
import { canDecide, isAdmin, isImporter, adminCount, bootstrapAdminsAt, ADMIN_ROLE, builtInAdminRole, IMPORTER_ROLE, builtInImporterRole } from './rules.js';

export const CONFIG_TYPES = ['workspace_initialized', 'settings_set', 'workflow_upsert', 'source_upsert', 'source_remove', 'person_upsert', 'person_remove', 'role_upsert', 'role_remove', 'alias_set', 'alias_remove', 'recipients_set', 'recipients_reset', 'group_upsert', 'group_remove'];

const lowerFlowMail = s => String(s == null ? '' : s).trim().toLowerCase();
// Event and import ids: the flow stamps only these, and a stamp file is named after them (I2)
const FILE_ID = /^[a-z0-9]+$/;
const idText = x => (x && (typeof x.id === 'string' || typeof x.id === 'number') ? String(x.id) : '');
// The content a stamp carries (ruling R13): `stamp.event` / `stamp.import` as the flow read the file at creation.
// Only an object whose id equals the stamp's key counts; anything else under that key is a bad stamp (badBody).
const stampBody = (stamp, field, id) => { const b = stamp && typeof stamp === 'object' ? stamp[field] : null; return b && typeof b === 'object' && !Array.isArray(b) && idText(b) === id ? b : null; };
// A stamp whose `event` / `import` key is present but holds no usable body (not an object, an array, another id) is
// a bad stamp: the event or import is invalid/bad-stamp and never falls back to the body-less rules (F5). Only a
// stamp without the key at all (older stamps) keeps those rules.
const badBody = (stamp, field, id) => !!stamp && typeof stamp === 'object' && Object.prototype.hasOwnProperty.call(stamp, field) && !stampBody(stamp, field, id);

// Validity from the sign-in alone; null = the sign-in is good (verified or demo), the rules decide the rest.
function signinValidity(id) {
  if (id.status === 'pending') return { status: 'pending' };
  if (id.status === 'tampered') return { status: 'tampered' };
  if (id.status === 'conflict') return { status: 'invalid', reason: 'conflict' };
  if (id.status === 'bad-stamp') return { status: 'invalid', reason: 'bad-stamp' };
  return null;
}

// The record behind `key` in the trusted import of its source latest at `at` (decisions are judged against what
// the decider saw, not against later imports). `trusted[srcId]` = [{ i, t }] sorted by rule time t. The item carries
// `parties`: requestedFor/requestedBy/submittedBy of that key in every trusted import up to `at`, so an added import
// can never erase the self relation (`union`: stamp and author modes; demo keeps the latest import only, because the
// golden demo data changes requestedBy between imports). `importer` = the e-mail that signed the import judged
// against (null in demo). { item, importer } or { reason: 'unknown-item' | 'untrusted-item' }.
// `blocked[srcId]` (and `blocked['*']`, any source) = rule times of imports that exist but cannot be trusted
// (conflict, changed without a stamp body, file missing without a stamp body): when one is newer than the latest
// trusted import and at or before `at`, the decision is never judged against the older import (R13), it is
// untrusted-item. Otherwise deleting or spoiling a closing import would reopen the request.
function itemAt(c, trusted, blocked, key, at, strict, union) {
  const srcId = String(key || '').split(':')[1];
  const src = c.sources[srcId];
  if (!src) return { reason: 'unknown-item' };
  const upTo = (trusted[srcId] || []).filter(x => x.t <= at);
  const latest = upTo[upTo.length - 1];
  if ([...(blocked[srcId] || []), ...(blocked['*'] || [])].some(b => b <= at && (!latest || b >= latest.t))) return { reason: 'untrusted-item' };
  if (!latest) return { reason: strict ? 'untrusted-item' : 'unknown-item' };
  const r = recordsOf(c, src, latest).get(key);
  if (!r) return { reason: 'unknown-item' };
  const parties = [];
  if (union) upTo.forEach(x => { const y = recordsOf(c, src, x).get(key); if (y) parties.push(y.requestedFor, y.requestedBy, y.submittedBy); });
  const workflowId = sourceWorkflow(src);
  return { importer: latest.email, item: { ...r, key, workflowId, defVersion: defVersionAt(c, workflowId, latest.t), parties: parties.filter(Boolean) } };
}

// key -> record of one trusted import, built once per import. Item keys depend on the source and the aliases
// (rotation/access keys), so the map is rebuilt when either changed since (c.aliases is replaced on every alias change).
function recordsOf(c, src, entry) {
  const m = entry.map;
  if (m && m.src === src && m.aliases === c.aliases) return m.byKey;
  const byKey = new Map();
  recordList(entry.i).forEach(x => { const k = itemKey(c, src, x); if (!byKey.has(k)) byKey.set(k, x); });
  entry.map = { src, aliases: c.aliases, byKey };
  return byKey;
}

// A rule result that an import still awaiting its stamp could change (it may turn out to precede the decision)
const IMPORT_REASONS = ['unknown-item', 'untrusted-item', 'no-role', 'item-closed', 'own-import'];

// events -> State. `workflows` = bundled definitions (version 1 each); workflow_upsert and the legacy settings
// requiredApprovals/approvalMode add versions on top. `stamps`: eventId -> stamp file; `mode`: "stamp" (default,
// fails closed: no stamp = not counted) | "author" | "demo" (see identity.js). `imports`: the decisions are
// judged against the import latest at their time; in stamp mode only against trusted imports, i.e. those whose
// stamp `stamps["import-<importId>"]` verifies for their file (`_file`, set by FolderStore), timed by the stamp's
// `created` (State.importTrust). A stamp whose event or import file is missing is listed in State.invalid as
// `deleted` / `deleted-import` (stamps are protected, so deletions become visible).
// Ruling R13: a stamp that carries the content (`event` / `import`, copied by the flow at creation) is the event
// or import; the file is only shown. State.bodies[eventId] = the event taken from its stamp, State.copies =
// [{ kind, id, file }] files that carry a stamped id under another file name (conflict, no effect), State.imports
// = the imports the display should use (outside demo: admitted ones only), State.otherImports = the rest (history).
// One pass in (rule time, id) order, where rule time = stamp `created` (server clock) for verified events, else
// `at`. Rule time needs no people (only the sign-in), so identity, admin rights, people and the rules evolve
// together without circularity: each event's sign-in is resolved against the people applied before it, and
// configuration applies only if a verified admin made it (demo: always, as before).
export function replay(events, workflows, stamps = {}, mode = 'stamp', imports = []) {
  mode = mode || 'stamp';
  stamps = stamps || {};
  const enforced = mode !== 'demo';
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: { [ADMIN_ROLE]: builtInAdminRole(), [IMPORTER_ROLE]: builtInImporterRole() }, aliases: {}, recipientOverrides: {}, groups: {}, notes: {}, assign: {}, decisions: {}, flow: {}, reminders: [], lastReminded: {}, reminderRequests: [], workflows: {}, invalid: [], identity: {}, validity: {}, counted: {}, uncounted: {}, touch: {}, importTrust: {}, admin: { email: null, eventId: null, via: enforced ? null : 'demo', bound: false, bootstrap: [] } };
  const addVersion = (def, e, at) => { const w = c.workflows[def.id]; const version = w ? w.versions.length + 1 : 1; (w || (c.workflows[def.id] = { current: null, versions: [] })).versions.push({ version, def, at, by: e.by, eventId: e.id }); c.workflows[def.id].current = def; };
  (workflows || []).forEach(def => { const r = defineWorkflow(def); if (r.ok) addVersion(JSON.parse(JSON.stringify(def)), { by: 'bundled', id: null }, ''); else c.invalid.push({ eventId: null, type: 'bundled_workflow', errors: r.errors }); });
  function badDefinition(e, errors) { mark(e, { status: 'invalid', reason: 'bad-definition' }, errors); }
  const override = (key, value, e, at) => {
    const w = c.workflows['access-approvals'];
    if (!w) return;
    const def = JSON.parse(JSON.stringify(w.current));
    if (key === 'approvalMode') def.approvalMode = value; else { const st = def.stages.find(x => x.id === 'decide'); if (st) st.required = Number(value); }
    const r = defineWorkflow(def);
    if (r.ok) addVersion(def, e, at); else badDefinition(e, r.errors);
  };
  const mark = (e, v, errors) => {
    c.validity[e.id] = v;
    c.invalid = c.invalid.filter(x => x.eventId !== e.id || x.type !== e.type);
    if (v.status !== 'valid') c.invalid.push({ eventId: e.id, type: e.type, status: v.status, reason: v.reason, errors: errors || [v.reason || v.status] });
  };
  const conflictOf = e => ({ status: 'conflict', email: null, personId: null, labelMismatch: false, time: e.at });

  // Which events take part (ruling R13, I2). `entries` = [{ e, bodied?, conflict? }], one per event id (demo: one
  // per file). An id that is not ^[a-z0-9]+$ is invalid/bad-id and never counts (the flow never stamps it).
  // Stamp mode: when the stamp carries the content (`stamp.event`), that content IS the event: the file is only
  // shown, so editing, replacing, copying or deleting it changes nothing; a stamp whose file is missing still counts.
  // Files carrying the same id under another file name than the stamp's `fileName` are copies: conflict, no effect.
  // Without a body (older stamps) the file is the event as before, and of several files with one id only the file
  // the stamp names resolves; with no such file (or no stamp, or author mode) the id is conflict as a whole.
  const files = (events || []).filter(e => e && typeof e === 'object');
  const groups = new Map(), dup = new Set(), entries = [];
  c.copies = []; c.bodies = {};
  files.forEach(e => {
    const id = idText(e);
    if (FILE_ID.test(id)) { if (!groups.has(id)) groups.set(id, []); groups.get(id).push(e); return; }
    c.identity[id] = { status: 'bad-id', email: null, personId: null, labelMismatch: false, time: e.at };
    mark({ id, type: e.type }, { status: 'invalid', reason: 'bad-id' });
  });
  const asId = (e, id) => (e.id === id ? e : { ...e, id });
  const copy = (id, f) => c.copies.push({ kind: 'event', id, file: f._file });
  const fromStamp = (id, body) => { const e = { ...body, id, _file: stamps[id].fileName }; c.bodies[id] = e; entries.push({ e, bodied: true }); };
  groups.forEach((fs, id) => {
    if (!enforced) { if (fs.length > 1) dup.add(id); fs.forEach(e => entries.push({ e: asId(e, id) })); return; }
    const st = mode === 'stamp' ? stamps[id] : undefined;
    const body = mode === 'stamp' ? stampBody(st, 'event', id) : null;
    if (body) { fromStamp(id, body); fs.forEach(f => { if (f._file !== st.fileName) copy(id, f); }); return; }
    // a bad stamp (F5): the file the stamp names (else one representative by content) is shown, it does nothing
    if (badBody(st, 'event', id)) {
      const own = fs.filter(f => f._file === st.fileName);
      const shown = own.length === 1 ? own[0] : fs.slice().sort((a, b) => codeOrder(JSON.stringify(a), JSON.stringify(b)))[0];
      fs.forEach(f => { if (f !== shown) copy(id, f); });
      entries.push({ e: asId(shown, id), badStamp: true });
      return;
    }
    if (fs.length === 1) { entries.push({ e: asId(fs[0], id) }); return; }
    const own = st ? fs.filter(f => f._file === st.fileName) : [];
    if (own.length === 1) { entries.push({ e: asId(own[0], id) }); fs.forEach(f => { if (f !== own[0]) copy(id, f); }); return; }
    // one representative (by content, never by arrival) carries the conflict; it decides and configures nothing
    fs.forEach(f => copy(id, f));
    entries.push({ e: fs.map(f => asId(f, id)).sort((a, b) => codeOrder(JSON.stringify(a), JSON.stringify(b)))[0], conflict: true });
  });
  if (mode === 'stamp') Object.keys(stamps).sort(codeOrder).forEach(k => { if (FILE_ID.test(k) && !groups.has(k)) { const body = stampBody(stamps[k], 'event', k); if (body) fromStamp(k, body); } });
  // a total order: demo copies of a duplicate id are ordered by content, never by arrival
  const tie = (a, b) => codeOrder(a.e.id, b.e.id) || (dup.has(a.e.id) ? codeOrder(JSON.stringify(a.e), JSON.stringify(b.e)) : 0);
  // the sign-in without people: status, e-mail and server time do not depend on who is configured.
  // Ids are ^[a-z0-9]+$, so "_bootstrap" (the admin list) and "import-…" (import stamps) are never an event's stamp.
  const identityOf = (x, state) => (x.conflict ? conflictOf(x.e) : x.badStamp ? { ...conflictOf(x.e), status: 'bad-stamp' } : resolveIdentity(state, x.e, mode === 'stamp' ? stamps[x.e.id] : undefined, mode, !!x.bodied));
  const signin = x => identityOf(x, { people: {} });

  // Bootstrap (spec 5.5, rulings R8, R10). Members can edit, delete and copy files in events/, so in stamp mode the
  // first admins never come from there: they are listed in the protected file stamps/_bootstrap.json, written by
  // the site owner (FolderStore passes it as stamps._bootstrap): { "admins": [{ email, from?, until? }] }, a plain
  // string = { email } without bounds. An entry counts for an event whose rule time t has from <= t < until, so
  // ending an admin (setting `until`) keeps their earlier configuration valid. Entries without e-mail or with an
  // unparseable date are ignored; no valid entry: no admin, every configuration is invalid/no-bootstrap.
  // workspace_initialized grants nothing in stamp mode. Configuration cannot take a valid entry's rights away.
  // Author mode (lists) keeps the earlier rule: the earliest of workspace_initialized and person_upsert by `at`
  // is admin, and the first person record carrying that e-mail holds `admin` from then on.
  if (mode === 'stamp') {
    const b = stamps._bootstrap;
    const bound = v => (v == null || v === '' ? null : isNaN(Date.parse(v)) ? undefined : isoTime(v));
    const entries = (b && typeof b === 'object' && Array.isArray(b.admins) ? b.admins : []).map(x => {
      const o = typeof x === 'string' ? { email: x } : x && typeof x === 'object' ? x : {};
      const email = typeof o.email === 'string' ? lowerFlowMail(o.email) : '';
      const from = bound(o.from), until = bound(o.until);
      return email && from !== undefined && until !== undefined ? { email, from, until } : null;
    }).filter(Boolean);
    c.admin = entries.length ? { ...c.admin, via: 'bootstrap', bootstrap: entries } : { ...c.admin, via: 'no-bootstrap' };
  } else if (mode === 'author') {
    const first = entries.filter(x => (x.e.type === 'workspace_initialized' || x.e.type === 'person_upsert') && x.e.account)
      .sort((x, y) => codeOrder(isoTime(x.e.at), isoTime(y.e.at)) || tie(x, y))[0];
    const id = first && signin(first);
    if (id && id.status === 'verified') c.admin = { ...c.admin, email: id.email, eventId: first.e.id, via: first.e.type === 'workspace_initialized' ? 'workspace_initialized' : 'first-person' };
  }
  const isBootstrap = (email, t) => !!email && bootstrapAdminsAt(c, t).includes(lowerFlowMail(email));
  // a configuration event counts only from a verified admin at its rule time: a person holding admin, a bootstrap
  // e-mail (stamp mode), or the author-mode bootstrap e-mail while no person record carries it yet
  const byAdmin = (id, t) => id.status === 'verified' && (isBootstrap(id.email, t) || (!c.admin.bound && !!c.admin.email && id.email === c.admin.email) || isAdmin(c, id.personId, t));
  const configValidity = (e, id, t) => {
    const v = enforced ? signinValidity(id) || (byAdmin(id, t) ? null : { status: 'invalid', reason: c.admin.via === 'no-bootstrap' ? 'no-bootstrap' : 'not-admin' }) : null;
    if (v) return v;
    if ((e.type === 'role_upsert' || e.type === 'role_remove') && [ADMIN_ROLE, IMPORTER_ROLE].includes((e.payload || {}).id)) return { status: 'invalid', reason: 'built-in' };
    return null;
  };
  // People change only through here. A bootstrap admin's record cannot be removed or moved to another e-mail;
  // the author-mode bootstrap record holds admin from its first appearance; a change that leaves nobody able to
  // administer is refused (not in demo mode, which has no admins).
  const changePeople = (e, p, t) => {
    const old = c.people[p.id];
    if (enforced && old && isBootstrap(old.email, t) && (e.type === 'person_remove' || lowerFlowMail(p.email) !== lowerFlowMail(old.email))) { mark(e, { status: 'invalid', reason: 'bootstrap-admin' }); return; }
    const people = { ...c.people };
    let bound = c.admin.bound;
    if (e.type === 'person_remove') delete people[p.id];
    else {
      let rec = p;
      if (!bound && c.admin.email && lowerFlowMail(p.email) === c.admin.email) { rec = { ...p, roles: [...new Set([...list(p.roles), ADMIN_ROLE])] }; bound = true; }
      people[p.id] = rec;
    }
    if (enforced && !adminCount({ people, roles: c.roles, admin: { ...c.admin, bound } }, t)) { mark(e, { status: 'invalid', reason: 'last-admin' }); return; }
    c.people = people; c.admin.bound = bound;
  };

  // Import trust (R7). Members can write imports/, so in stamp mode a decision is judged only against imports whose
  // stamp verifies like an event's (same file, untouched, readable `created`, id used by one import only); their
  // rule time is the stamp's `created`. Author mode trusts an import at its `importedAt` when it carries the list
  // author's e-mail (`account`, set by ListStore), else it is pending; demo trusts every import, as before.
  // Each trusted entry keeps the importer's e-mail for the own-import rule (R12).
  // Stamp mode applies the event rules of R13 to imports: a stamp carrying the content (`stamp.import`) is the
  // import (the file is only shown; copies under another file name are conflict), and a source whose newer import
  // exists but cannot be trusted never falls back to an older one (`blocked`, see itemAt).
  // `State.imports` = what the display uses. Outside demo mode only admitted imports (trusted, signed by an Importer),
  // the stamp's content where there is one; every other import (pending, bad-id, conflict, tampered, bad-stamp,
  // not-importer, copies) is in `State.otherImports`, for the import history only. A fresh import therefore reaches
  // the lists once its stamp arrives. Demo mode: every import is in State.imports, as before.
  // R14: in stamp and author mode a verified import counts only if its signer holds `importer` at its rule time.
  // People change during the pass, so each verified import is a pass entry (`gated`) at its rule time, before the
  // events of that time; one whose signer is no Importer is not trusted and does not block its source.
  const strict = mode === 'stamp';
  const impFiles = (imports || []).filter(i => i && typeof i === 'object');
  const trusted = {}, unstampedSources = new Set(), blocked = {}, gated = [], admitted = new Set();
  const addTrusted = (i, s) => { admitted.add(i); (trusted[i.sourceId] = trusted[i.sourceId] || []).push({ i, t: isoTime(s.time), email: s.email }); };
  const block = (srcId, time) => (blocked[srcId] = blocked[srcId] || []).push(isoTime(time));
  const serverTime = (st, fallback) => (st && st.created && !isNaN(Date.parse(st.created)) ? st.created : fallback);
  c.imports = strict ? [] : impFiles;
  if (!strict) impFiles.forEach(i => {
    const id = idText(i);
    const email = enforced ? lowerFlowMail(i.account) : '';
    const s = !enforced ? { status: 'demo', email: null, time: i.importedAt } : { status: email ? 'verified' : 'pending', email: email || null, time: i.importedAt };
    c.importTrust[id] = s;
    if (s.status === 'pending') unstampedSources.add(i.sourceId);
    else if (enforced) gated.push({ i, s });
    else addTrusted(i, s);
  });
  else {
    const impGroups = new Map();
    impFiles.forEach(i => { const id = idText(i); if (!impGroups.has(id)) impGroups.set(id, []); impGroups.get(id).push(i); });
    Object.keys(stamps).sort(codeOrder).forEach(k => { const id = k.slice(7); if (k.startsWith('import-') && !impGroups.has(id) && stampBody(stamps[k], 'import', id)) impGroups.set(id, []); });
    impGroups.forEach((fs, id) => {
      const st = stamps['import-' + id];
      const body = FILE_ID.test(id) ? stampBody(st, 'import', id) : null;
      let s, eff = null;
      if (!FILE_ID.test(id)) { s = { status: 'bad-id', email: null, time: fs[0].importedAt }; c.imports.push(...fs); }
      else if (body) {
        eff = { ...body, id, _file: st.fileName };
        const r = resolveIdentity({ people: {} }, { at: eff.importedAt, _file: eff._file }, st, 'stamp', true);
        s = { status: r.status, email: r.email, time: r.time, ...(r.changed ? { changed: true } : {}) };
        fs.forEach(i => { if (i._file !== st.fileName) c.copies.push({ kind: 'import', id, file: i._file }); });
        c.imports.push(eff);
      } else if (badBody(st, 'import', id)) {
        // a bad stamp (F5): not trusted and, like a changed import without a body, it blocks its source
        s = { status: 'invalid', reason: 'bad-stamp', email: null, time: serverTime(st, fs[0].importedAt) };
        c.imports.push(...fs);
      } else {
        const own = st ? fs.filter(i => i._file === st.fileName) : [];
        if (fs.length > 1 && own.length !== 1) { s = { status: 'conflict', email: null, time: fs[0].importedAt }; fs.forEach(i => c.copies.push({ kind: 'import', id, file: i._file })); }
        else {
          eff = fs.length > 1 ? own[0] : fs[0];
          fs.forEach(i => { if (i !== eff) c.copies.push({ kind: 'import', id, file: i._file }); });
          const r = resolveIdentity({ people: {} }, { at: eff.importedAt, _file: eff._file }, st, 'stamp');
          s = { status: r.status, email: r.email, time: r.time };
        }
        c.imports.push(...fs);
      }
      c.importTrust[id] = s;
      if (s.status === 'pending') fs.forEach(i => unstampedSources.add(i.sourceId));
      else if (s.status === 'verified') gated.push({ i: eff, s });
      // exists but cannot be trusted: never fall back past it (bad ids are anyone's junk, the flow never stamps them)
      else if (s.status !== 'bad-id') (eff ? [eff] : fs).forEach(i => block(i.sourceId, serverTime(st, i.importedAt)));
    });
    // an import file deleted while its stamp has no body: the source it closed is unknown, so every source fails closed
    Object.keys(stamps).forEach(k => { const id = k.slice(7); if (k.startsWith('import-') && !impGroups.has(id)) block('*', serverTime(stamps[k], '')); });
  }
  Object.values(trusted).forEach(a => a.sort((x, y) => codeOrder(x.t, y.t) || importOrder(x.i, y.i)));
  // May `personId` decide on `key` at rule time t? Against the trusted import latest at t. If the decider signed that
  // import themselves, only an admin may (R12: otherwise a member could route, reopen or invent an item with their
  // own import and then decide it): invalid/own-import. A result an unstamped import of that source could still
  // change is pending (never counted) until that import's stamp arrives.
  const judge = (key, stage, personId, t, viaTool) => {
    const found = itemAt(c, trusted, blocked, key, t, strict, enforced);
    const person = c.people[personId];
    let v;
    if (found.item && found.importer && person && lowerFlowMail(person.email) === found.importer && !isAdmin(c, personId, t)) v = { status: 'invalid', reason: 'own-import' };
    else if (found.item) { const r = canDecide(c, found.item.workflowId, stage, found.item, personId, t); v = r.ok ? { status: 'valid' } : { status: 'invalid', reason: r.reason };
      // approvalMode "flow" (of the definition the item pinned): only flow responses count, never a tool decision
      // once a valid approval_requested exists for the item, the flow decides: a tool decision after it never counts
      if (v.status === 'valid' && viaTool && ((c.flow[key] || {}).requested && (c.validity[c.flow[key].requested.eventId] || {}).status === 'valid')) v = { status: 'invalid', reason: 'sent-to-flow' };
      if (v.status === 'valid' && viaTool && approvalModeOf(c, found.item.workflowId, found.item.defVersion) === 'flow') v = { status: 'invalid', reason: 'flow-mode' };
    }
    else v = { status: 'invalid', reason: found.reason };
    if (v.status === 'invalid' && IMPORT_REASONS.includes(v.reason) && unstampedSources.has(String(key || '').split(':')[1])) v = { status: 'pending' };
    return v;
  };
  // counted entries carry their rule time `at` (the close time for the metrics)
  const count = (key, d, t) => (c.counted[key] = c.counted[key] || []).push({ ...d, at: t });
  // who took part in an item (metrics, people involved): the verified signer's person id (its e-mail when no person
  // carries it); demo: the named person (payload.byId, else the person named by the label), else the label
  const actorOf = (e, id, p) => {
    if (id.status !== 'demo') return id.personId || id.email;
    const ppl = Object.values(c.people);
    const named = (p.byId && ppl.find(x => x.id === p.byId)) || ppl.find(x => norm(x.name) === norm(e.by));
    return named ? named.id : e.by;
  };
  const touch = (key, personId, t) => { if (key && personId) (c.touch[key] = c.touch[key] || []).push({ personId, at: t }); };
  const admitImport = ({ i, s }, t) => {
    if (isImporter(c, s.email, t)) return addTrusted(i, s);
    c.importTrust[idText(i)] = { status: 'invalid', reason: 'not-importer', email: s.email, time: s.time };
  };
  const timed = [...entries.map(x => { const s = signin(x); return { x, t: isoTime(s.status === 'verified' ? s.time : x.e.at) }; }),
    ...gated.map(g => ({ g, t: isoTime(g.s.time) }))];
  // rule time, then imports before events (in trusted order, so `trusted` stays sorted), then events by id
  timed.sort((a, b) => codeOrder(a.t, b.t) || (!!b.g - !!a.g) || (a.g ? importOrder(a.g.i, b.g.i) : tie(a.x, b.x))).forEach(({ x, g, t }) => {
    if (g) { admitImport(g, t); return; }
    const e = x.e;
    const p = e.payload && typeof e.payload === 'object' ? e.payload : {};
    // who signed in, with the people applied up to this rule time, so later e-mail changes never re-attribute it
    const id = c.identity[e.id] = identityOf(x, c);
    // a bad stamp (F5): kept and marked, no effect of any kind (not even a note)
    if (id.status === 'bad-stamp') { mark(e, signinValidity(id)); return; }
    // configuration that is pending, tampered, in conflict or not from an admin is kept and marked, never applied
    if (CONFIG_TYPES.includes(e.type)) { const v = configValidity(e, id, t); mark(e, v || { status: 'valid' }); if (v) return; }
    switch (e.type) {
      case 'settings_set': c.settings[p.key] = p.value; if (p.key === 'requiredApprovals' || p.key === 'approvalMode') override(p.key, p.value, e, t); break;
      case 'workflow_upsert': { const r = defineWorkflow(p); if (r.ok) addVersion(p, e, t); else badDefinition(e, r.errors); break; }
      case 'source_upsert': c.sources[p.id] = p; break;
      case 'source_remove': delete c.sources[p.id]; break;
      case 'person_upsert': case 'person_remove': changePeople(e, p, t); break;
      case 'role_upsert': c.roles[p.id] = migrateRole(p); break;
      case 'role_remove': delete c.roles[p.id]; break;
      // replaced, not mutated: recordsOf notices the change by identity
      case 'alias_set': c.aliases = { ...c.aliases, [norm(p.alias)]: { alias: p.alias, canonical: p.canonical } }; break;
      case 'recipients_set': c.recipientOverrides = { ...c.recipientOverrides, [p.accountKey]: { to: cleanRecipientEntries(p.to), label: String(p.label || ''), by: e.by, at: e.at, eventId: e.id } }; break;
      case 'recipients_reset': { const o = { ...c.recipientOverrides }; delete o[p.accountKey]; c.recipientOverrides = o; break; }
      case 'group_upsert': c.groups = { ...c.groups, [p.id]: { id: p.id, name: String(p.name || '').trim(), description: String(p.description || '').trim(), members: cleanGroupMembers(p.members), by: e.by, at: e.at } }; break;
      case 'group_remove': {
        // a group that an account still uses stays (a racing remove from another admin)
        if (Object.values(c.recipientOverrides).some(o => (o.to || []).some(x => x.group === p.id))) { mark(e, { status: 'invalid', reason: 'group-in-use' }); break; }
        const g = { ...c.groups }; delete g[p.id]; c.groups = g; break;
      }
      case 'alias_remove': { const a = { ...c.aliases }; delete a[norm(p.alias)]; c.aliases = a; break; }
      case 'note_added': (c.notes[p.itemKey] = c.notes[p.itemKey] || []).push({ text: p.text, by: e.by, at: e.at }); if (!signinValidity(id)) touch(p.itemKey, actorOf(e, id, p), t); break;
      case 'item_assigned': c.assign[p.itemKey] = { personId: p.personId, by: e.by, at: e.at }; if (!signinValidity(id)) touch(p.itemKey, actorOf(e, id, p), t); break;
      case 'decision_recorded': {
        // counted for the signed-in person (demo: the label); the label never becomes the approver
        const personId = id.status === 'demo' ? p.byId : id.personId;
        const stage = p.stage || 'decide';
        let v = signinValidity(id);
        if (!v && !personId) v = { status: 'invalid', reason: 'unknown-person' };
        if (!v && p.decision !== 'approved' && p.decision !== 'rejected') v = { status: 'invalid', reason: 'unknown-decision' };
        if (!v) v = judge(p.itemKey, stage, personId, t, true);
        mark(e, v);
        const signed = id.labelMismatch && c.people[personId];
        const entry = { decision: p.decision, comment: p.comment, by: signed ? signed.name : e.by, byId: v.status === 'valid' ? personId : p.byId, at: e.at, ...(signed ? { label: e.by } : {}) };
        if (v.status === 'valid') { (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push(entry); count(p.itemKey, { byId: personId, decision: p.decision, stage, via: 'tool', eventId: e.id }, t); touch(p.itemKey, personId, t); }
        else (c.uncounted[p.itemKey] = c.uncounted[p.itemKey] || []).push({ ...entry, eventId: e.id, ...v });
        break;
      }
      // a marker that a flow was started; it decides nothing, so it shows whatever its sign-in says
      // the first valid request stays: a later pending, tampered or conflicting one (e.g. written straight into
      // events/) must not replace it and so lift the sent-to-flow block; a valid one replaces a non-valid one
      case 'approval_requested': {
        const v = signinValidity(id) || { status: 'valid' };
        mark(e, v);
        if (v.status === 'valid') touch(p.itemKey, actorOf(e, id, p), t);
        const fl = c.flow[p.itemKey] = c.flow[p.itemKey] || {};
        const held = fl.requested && (c.validity[fl.requested.eventId] || {}).status === 'valid';
        if (!fl.requested || (!held && v.status === 'valid')) fl.requested = { at: e.at, by: e.by, approverEmails: p.approverEmails || [], eventId: e.id };
        break;
      }
      // the flow is not a decider: its file must come from a flow account, then each response counts as the
      // responder's own decision (matched by e-mail, checked like a decision made at the result's time)
      case 'approval_completed': {
        let v = signinValidity(id);
        if (!v && id.status !== 'demo' && !list(c.settings.flowAccounts).map(lowerFlowMail).includes(id.email)) v = { status: 'invalid', reason: 'not-flow-account' };
        mark(e, v || { status: 'valid' });
        if (v) break;
        const checked = (p.responses || []).map(r => {
          const email = lowerFlowMail(r.email);
          const decision = /^approve/i.test(String(r.response || '')) ? 'approved' : /^reject/i.test(String(r.response || '')) ? 'rejected' : null;
          const who = email ? Object.values(c.people).find(x => lowerFlowMail(x.email) === email) : null;
          const res = !decision ? { status: 'invalid', reason: 'unknown-decision' } : !who ? { status: 'invalid', reason: 'unknown-person' } : judge(p.itemKey, p.stage || 'decide', who.id, t);
          if (res.status === 'valid') { count(p.itemKey, { byId: who.id, decision, stage: p.stage || 'decide', via: 'flow', eventId: e.id }, t); touch(p.itemKey, who.id, t); }
          return { email, personId: who ? who.id : null, ...res };
        });
        (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [], eventId: e.id, checked };
        break;
      }
      // a reminder sent by hand: asked for by an admin or an Importer, sent by the flow that watches events/, which
      // then logs a reminder_sent of kind 'manual' naming this event. Kept with its validity, so the record can show
      // a request that is still waiting or was not allowed.
      case 'reminder_requested': {
        let v = signinValidity(id);
        if (!v && id.status !== 'demo' && !(byAdmin(id, t) || isImporter(c, id.email, t))) v = { status: 'invalid', reason: 'not-allowed' };
        mark(e, v || { status: 'valid' });
        c.reminderRequests.push({ at: t, by: e.by, itemKeys: list(p.itemKeys).map(String), to: list(p.to), cc: list(p.cc), note: String(p.note || ''), test: p.test === true, eventId: e.id, status: v ? v.status : 'valid' });
        break;
      }
      // the send log (plan 5): the flow reports each reminder mail it sent; like a flow result it counts only from a flow account
      case 'reminder_sent': {
        let v = signinValidity(id);
        if (!v && id.status !== 'demo' && !list(c.settings.flowAccounts).map(lowerFlowMail).includes(id.email)) v = { status: 'invalid', reason: 'not-flow-account' };
        mark(e, v || { status: 'valid' });
        if (v) break;
        const keys = list(p.itemKeys).map(String);
        c.reminders.push({ at: t, kind: p.kind, group: p.group == null ? null : p.group, to: list(p.to), cc: list(p.cc), itemKeys: keys, eventId: e.id,
          level: Number(p.level) || null, requestEventId: p.requestEventId ? String(p.requestEventId) : null });
        if (p.kind !== 'test') keys.forEach(k => { c.lastReminded[k] = t; });  // a test mail reached nobody real
        break;
      }
    }
  });
  // the display shows only admitted imports (I1); the rest stays visible in the import history only
  const shown = c.imports;
  c.imports = enforced ? shown.filter(i => admitted.has(i)) : shown;
  c.otherImports = enforced ? shown.filter(i => !admitted.has(i)) : [];
  // Deletions (R9): stamps/ is protected, so a stamp whose event or import file is gone shows that someone deleted
  // it: no file of that id carries the stamp's `fileName`. With a body (R13) the stamp's content still counts.
  if (strict) {
    const have = new Set([...files.map(e => 'e:' + idText(e) + ':' + e._file), ...impFiles.map(i => 'i:' + idText(i) + ':' + i._file)]);
    Object.keys(stamps).sort(codeOrder).forEach(k => {
      if (k.startsWith('_')) return;
      const st = stamps[k] || {}, imp = k.startsWith('import-'), id = imp ? k.slice(7) : k;
      if (have.has((imp ? 'i:' : 'e:') + id + ':' + st.fileName)) return;
      const counts = !!stampBody(st, imp ? 'import' : 'event', id) && FILE_ID.test(id);
      c.invalid.push({ eventId: id, type: imp ? 'deleted-import' : 'deleted', errors: [imp ? 'import file missing' : 'event file missing'], ...(counts ? { stillCounts: true } : {}) });
    });
  }
  return c;
}

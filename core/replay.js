import { DEFAULT_SETTINGS, norm, list, isoTime } from './util.js';
import { defineWorkflow, migrateRole, defVersionAt, approvalModeOf } from './workflows.js';
import { resolveIdentity } from './identity.js';
import { itemKey, importOrder } from './access.js';
import { canDecide, isAdmin, adminCount, bootstrapAdminsAt, ADMIN_ROLE, builtInAdminRole } from './rules.js';

export const CONFIG_TYPES = ['workspace_initialized', 'settings_set', 'workflow_upsert', 'source_upsert', 'source_remove', 'person_upsert', 'person_remove', 'role_upsert', 'role_remove', 'alias_set', 'alias_remove'];

const lowerFlowMail = s => String(s == null ? '' : s).trim().toLowerCase();

// Validity from the sign-in alone; null = the sign-in is good (verified or demo), the rules decide the rest.
function signinValidity(id) {
  if (id.status === 'pending') return { status: 'pending' };
  if (id.status === 'tampered') return { status: 'tampered' };
  if (id.status === 'conflict') return { status: 'invalid', reason: 'conflict' };
  return null;
}

// The record behind `key` in the trusted import of its source latest at `at` (decisions are judged against what
// the decider saw, not against later imports). `trusted[srcId]` = [{ i, t }] sorted by rule time t. The item carries
// `parties`: requestedFor/requestedBy/submittedBy of that key in every trusted import up to `at`, so an added import
// can never erase the self relation (`union`: stamp and author modes; demo keeps the latest import only, because the
// golden demo data changes requestedBy between imports). `importer` = the e-mail that signed the import judged
// against (null in demo). { item, importer } or { reason: 'unknown-item' | 'untrusted-item' }.
function itemAt(c, trusted, key, at, strict, union) {
  const srcId = String(key || '').split(':')[1];
  const src = c.sources[srcId];
  if (!src) return { reason: 'unknown-item' };
  const upTo = (trusted[srcId] || []).filter(x => x.t <= at);
  const latest = upTo[upTo.length - 1];
  if (!latest) return { reason: strict ? 'untrusted-item' : 'unknown-item' };
  const r = recordsOf(c, src, latest).get(key);
  if (!r) return { reason: 'unknown-item' };
  const parties = [];
  if (union) upTo.forEach(x => { const y = recordsOf(c, src, x).get(key); if (y) parties.push(y.requestedFor, y.requestedBy, y.submittedBy); });
  const workflowId = src.workflow || 'access-approvals';
  return { importer: latest.email, item: { ...r, key, workflowId, defVersion: defVersionAt(c, workflowId, latest.t), parties: parties.filter(Boolean) } };
}

// key -> record of one trusted import, built once per import. Item keys depend on the source and the aliases
// (rotation/access keys), so the map is rebuilt when either changed since (c.aliases is replaced on every alias change).
function recordsOf(c, src, entry) {
  const m = entry.map;
  if (m && m.src === src && m.aliases === c.aliases) return m.byKey;
  const byKey = new Map();
  (entry.i.records || []).forEach(x => { const k = itemKey(c, src, x); if (!byKey.has(k)) byKey.set(k, x); });
  entry.map = { src, aliases: c.aliases, byKey };
  return byKey;
}

// A rule result that an import still awaiting its stamp could change (it may turn out to precede the decision)
const IMPORT_REASONS = ['unknown-item', 'untrusted-item', 'no-role', 'item-closed', 'own-import'];
const IMPORT_ID = /^[a-z0-9]+$/;

// events -> State. `workflows` = bundled definitions (version 1 each); workflow_upsert and the legacy settings
// requiredApprovals/approvalMode add versions on top. `stamps`: eventId -> stamp file; `mode`: "stamp" (default,
// fails closed: no stamp = not counted) | "author" | "demo" (see identity.js). `imports`: the decisions are
// judged against the import latest at their time; in stamp mode only against trusted imports, i.e. those whose
// stamp `stamps["import-<importId>"]` verifies for their file (`_file`, set by FolderStore), timed by the stamp's
// `created` (State.importTrust). A stamp whose event or import file is missing is listed in State.invalid as
// `deleted` / `deleted-import` (stamps are protected, so deletions become visible).
// One pass in (rule time, id) order, where rule time = stamp `created` (server clock) for verified events, else
// `at`. Rule time needs no people (only the sign-in), so identity, admin rights, people and the rules evolve
// together without circularity: each event's sign-in is resolved against the people applied before it, and
// configuration applies only if a verified admin made it (demo: always, as before).
export function replay(events, workflows, stamps = {}, mode = 'stamp', imports = []) {
  mode = mode || 'stamp';
  stamps = stamps || {};
  const enforced = mode !== 'demo';
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: { [ADMIN_ROLE]: builtInAdminRole() }, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {}, workflows: {}, invalid: [], identity: {}, validity: {}, counted: {}, uncounted: {}, importTrust: {}, admin: { email: null, eventId: null, via: enforced ? null : 'demo', bound: false, bootstrap: [] } };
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
  const seen = new Set(), dup = new Set();
  events.forEach(e => { if (seen.has(e.id)) dup.add(e.id); seen.add(e.id); });
  // a total order: copies of a duplicate id (all "conflict") are ordered by content, never by arrival
  const tie = (a, b) => a.id.localeCompare(b.id) || (dup.has(a.id) ? JSON.stringify(a).localeCompare(JSON.stringify(b)) : 0);
  // an id shared by several events is never trusted, whatever the arrival order
  const conflictOf = e => ({ status: 'conflict', email: null, personId: null, labelMismatch: false, time: e.at });
  // the sign-in without people: status, e-mail and server time do not depend on who is configured
  // keys starting with "_" (stamps._bootstrap is the admin list) or "import-" (import stamps) are never an event's stamp
  const stampOf = e => (/^(_|import-)/.test(String(e.id)) ? undefined : stamps[e.id]);
  const signin = e => (dup.has(e.id) && enforced ? conflictOf(e) : resolveIdentity({ people: {} }, e, stampOf(e), mode));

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
    const first = events.filter(e => (e.type === 'workspace_initialized' || e.type === 'person_upsert') && e.account)
      .sort((x, y) => isoTime(x.at).localeCompare(isoTime(y.at)) || tie(x, y))[0];
    const id = first && signin(first);
    if (id && id.status === 'verified') c.admin = { ...c.admin, email: id.email, eventId: first.id, via: first.type === 'workspace_initialized' ? 'workspace_initialized' : 'first-person' };
  }
  const isBootstrap = (email, t) => !!email && bootstrapAdminsAt(c, t).includes(lowerFlowMail(email));
  // a configuration event counts only from a verified admin at its rule time: a person holding admin, a bootstrap
  // e-mail (stamp mode), or the author-mode bootstrap e-mail while no person record carries it yet
  const byAdmin = (id, t) => id.status === 'verified' && (isBootstrap(id.email, t) || (!c.admin.bound && !!c.admin.email && id.email === c.admin.email) || isAdmin(c, id.personId, t));
  const configValidity = (e, id, t) => {
    const v = enforced ? signinValidity(id) || (byAdmin(id, t) ? null : { status: 'invalid', reason: c.admin.via === 'no-bootstrap' ? 'no-bootstrap' : 'not-admin' }) : null;
    if (v) return v;
    if ((e.type === 'role_upsert' || e.type === 'role_remove') && (e.payload || {}).id === ADMIN_ROLE) return { status: 'invalid', reason: 'built-in' };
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
  const strict = mode === 'stamp';
  const impSeen = new Set(), impDup = new Set();
  (imports || []).forEach(i => { const id = String(i.id); if (impSeen.has(id)) impDup.add(id); impSeen.add(id); });
  const trusted = {}, unstampedSources = new Set();
  (imports || []).forEach(i => {
    const id = String(i.id);
    let s;
    if (!enforced) s = { status: 'demo', email: null, time: i.importedAt };
    else if (!strict) { const email = lowerFlowMail(i.account); s = { status: email ? 'verified' : 'pending', email: email || null, time: i.importedAt }; }
    else if (impDup.has(id)) s = { status: 'conflict', email: null, time: i.importedAt };
    else if (!IMPORT_ID.test(id)) s = { status: 'bad-id', email: null, time: i.importedAt };
    else { const r = resolveIdentity({ people: {} }, { at: i.importedAt, _file: i._file }, stamps['import-' + id], 'stamp'); s = { status: r.status, email: r.email, time: r.time }; }
    c.importTrust[id] = s;
    if (s.status === 'pending') unstampedSources.add(i.sourceId);
    if (s.status === 'verified' || s.status === 'demo') (trusted[i.sourceId] = trusted[i.sourceId] || []).push({ i, t: isoTime(s.time), email: s.email });
  });
  Object.values(trusted).forEach(a => a.sort((x, y) => x.t.localeCompare(y.t) || importOrder(x.i, y.i)));
  // May `personId` decide on `key` at rule time t? Against the trusted import latest at t. If the decider signed that
  // import themselves, only an admin may (R12: otherwise a member could route, reopen or invent an item with their
  // own import and then decide it): invalid/own-import. A result an unstamped import of that source could still
  // change is pending (never counted) until that import's stamp arrives.
  const judge = (key, stage, personId, t, viaTool) => {
    const found = itemAt(c, trusted, key, t, strict, enforced);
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
  const mark = (e, v, errors) => {
    c.validity[e.id] = v;
    c.invalid = c.invalid.filter(x => x.eventId !== e.id || x.type !== e.type);
    if (v.status !== 'valid') c.invalid.push({ eventId: e.id, type: e.type, status: v.status, reason: v.reason, errors: errors || [v.reason || v.status] });
  };
  const count = (key, d) => (c.counted[key] = c.counted[key] || []).push(d);
  const timed = events.map(e => { const s = signin(e); return { e, t: isoTime(s.status === 'verified' ? s.time : e.at) }; });
  timed.sort((a, b) => a.t.localeCompare(b.t) || tie(a.e, b.e)).forEach(({ e, t }) => {
    const p = e.payload || {};
    // who signed in, with the people applied up to this rule time, so later e-mail changes never re-attribute it
    const id = c.identity[e.id] = dup.has(e.id) && enforced ? conflictOf(e) : resolveIdentity(c, e, stampOf(e), mode);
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
      case 'alias_remove': { const a = { ...c.aliases }; delete a[norm(p.alias)]; c.aliases = a; break; }
      case 'note_added': (c.notes[p.itemKey] = c.notes[p.itemKey] || []).push({ text: p.text, by: e.by, at: e.at }); break;
      case 'item_assigned': c.assign[p.itemKey] = { personId: p.personId, by: e.by, at: e.at }; break;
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
        if (v.status === 'valid') { (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push(entry); count(p.itemKey, { byId: personId, decision: p.decision, stage, via: 'tool', eventId: e.id }); }
        else (c.uncounted[p.itemKey] = c.uncounted[p.itemKey] || []).push({ ...entry, eventId: e.id, ...v });
        break;
      }
      // a marker that a flow was started; it decides nothing, so it shows whatever its sign-in says
      // the first valid request stays: a later pending, tampered or conflicting one (e.g. written straight into
      // events/) must not replace it and so lift the sent-to-flow block; a valid one replaces a non-valid one
      case 'approval_requested': {
        const v = signinValidity(id) || { status: 'valid' };
        mark(e, v);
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
          if (res.status === 'valid') count(p.itemKey, { byId: who.id, decision, stage: p.stage || 'decide', via: 'flow', eventId: e.id });
          return { email, personId: who ? who.id : null, ...res };
        });
        (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [], eventId: e.id, checked };
        break;
      }
    }
  });
  // Deletions (R9): stamps/ is protected, so a stamp whose event or import file is gone shows that someone deleted it
  if (strict) {
    const evIds = new Set(events.map(e => String(e.id)));
    Object.keys(stamps).sort().forEach(k => {
      if (k.startsWith('_')) return;
      if (k.startsWith('import-')) { if (!impSeen.has(k.slice(7))) c.invalid.push({ eventId: k.slice(7), type: 'deleted-import', errors: ['import file missing'] }); }
      else if (!evIds.has(k)) c.invalid.push({ eventId: k, type: 'deleted', errors: ['event file missing'] });
    });
  }
  return c;
}

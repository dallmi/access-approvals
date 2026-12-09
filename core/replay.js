import { DEFAULT_SETTINGS, norm, list, isoTime } from './util.js';
import { defineWorkflow, migrateRole, defVersionAt } from './workflows.js';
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

// The record behind `key` in its source's import latest at `at` (decisions are judged against what the
// decider saw, not against later imports). null when no such import or record exists.
function itemAt(c, importsBySource, key, at) {
  const srcId = String(key || '').split(':')[1];
  const src = c.sources[srcId];
  if (!src) return null;
  let latest = null;
  (importsBySource[srcId] || []).forEach(i => { if (isoTime(i.importedAt) <= at) latest = i; });
  if (!latest) return null;
  const r = (latest.records || []).find(x => itemKey(c, src, x) === key);
  if (!r) return null;
  const workflowId = src.workflow || 'access-approvals';
  return { ...r, key, workflowId, defVersion: defVersionAt(c, workflowId, isoTime(latest.importedAt)) };
}

// events -> State. `workflows` = bundled definitions (version 1 each); workflow_upsert and the legacy settings
// requiredApprovals/approvalMode add versions on top. `stamps`: eventId -> stamp file; `mode`: "stamp" (default,
// fails closed: no stamp = not counted) | "author" | "demo" (see identity.js). `imports`: the decisions are
// judged against the import latest at their time.
// One pass in (rule time, id) order, where rule time = stamp `created` (server clock) for verified events, else
// `at`. Rule time needs no people (only the sign-in), so identity, admin rights, people and the rules evolve
// together without circularity: each event's sign-in is resolved against the people applied before it, and
// configuration applies only if a verified admin made it (demo: always, as before).
export function replay(events, workflows, stamps = {}, mode = 'stamp', imports = []) {
  mode = mode || 'stamp';
  stamps = stamps || {};
  const enforced = mode !== 'demo';
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: { [ADMIN_ROLE]: builtInAdminRole() }, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {}, workflows: {}, invalid: [], identity: {}, validity: {}, counted: {}, uncounted: {}, admin: { email: null, eventId: null, via: enforced ? null : 'demo', bound: false, bootstrap: [] } };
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
  // keys starting with "_" are not event stamps (stamps._bootstrap is the admin list): never an event's stamp
  const stampOf = e => (String(e.id).startsWith('_') ? undefined : stamps[e.id]);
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

  const importsBySource = {};
  (imports || []).forEach(i => (importsBySource[i.sourceId] = importsBySource[i.sourceId] || []).push(i));
  Object.values(importsBySource).forEach(a => a.sort(importOrder));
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
      case 'alias_set': c.aliases[norm(p.alias)] = { alias: p.alias, canonical: p.canonical }; break;
      case 'alias_remove': delete c.aliases[norm(p.alias)]; break;
      case 'note_added': (c.notes[p.itemKey] = c.notes[p.itemKey] || []).push({ text: p.text, by: e.by, at: e.at }); break;
      case 'item_assigned': c.assign[p.itemKey] = { personId: p.personId, by: e.by, at: e.at }; break;
      case 'decision_recorded': {
        // counted for the signed-in person (demo: the label); the label never becomes the approver
        const personId = id.status === 'demo' ? p.byId : id.personId;
        const stage = p.stage || 'decide';
        let v = signinValidity(id);
        if (!v && !personId) v = { status: 'invalid', reason: 'unknown-person' };
        if (!v && p.decision !== 'approved' && p.decision !== 'rejected') v = { status: 'invalid', reason: 'unknown-decision' };
        const item = v ? null : itemAt(c, importsBySource, p.itemKey, t);
        if (!v && !item) v = { status: 'invalid', reason: 'unknown-item' };
        if (!v) { const r = canDecide(c, item.workflowId, stage, item, personId, t); v = r.ok ? { status: 'valid' } : { status: 'invalid', reason: r.reason }; }
        mark(e, v);
        const signed = id.labelMismatch && c.people[personId];
        const entry = { decision: p.decision, comment: p.comment, by: signed ? signed.name : e.by, byId: v.status === 'valid' ? personId : p.byId, at: e.at, ...(signed ? { label: e.by } : {}) };
        if (v.status === 'valid') { (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push(entry); count(p.itemKey, { byId: personId, decision: p.decision, stage, via: 'tool', eventId: e.id }); }
        else (c.uncounted[p.itemKey] = c.uncounted[p.itemKey] || []).push({ ...entry, eventId: e.id, ...v });
        break;
      }
      // a marker that a flow was started; it decides nothing, so it shows whatever its sign-in says
      case 'approval_requested': mark(e, signinValidity(id) || { status: 'valid' }); (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).requested = { at: e.at, by: e.by, approverEmails: p.approverEmails || [], eventId: e.id }; break;
      // the flow is not a decider: its file must come from a flow account, then each response counts as the
      // responder's own decision (matched by e-mail, checked like a decision made at the result's time)
      case 'approval_completed': {
        let v = signinValidity(id);
        if (!v && id.status !== 'demo' && !list(c.settings.flowAccounts).map(lowerFlowMail).includes(id.email)) v = { status: 'invalid', reason: 'not-flow-account' };
        mark(e, v || { status: 'valid' });
        if (v) break;
        const item = itemAt(c, importsBySource, p.itemKey, t);
        const checked = (p.responses || []).map(r => {
          const email = lowerFlowMail(r.email);
          const decision = /^approve/i.test(String(r.response || '')) ? 'approved' : /^reject/i.test(String(r.response || '')) ? 'rejected' : null;
          const who = email ? Object.values(c.people).find(x => lowerFlowMail(x.email) === email) : null;
          let res = !decision ? { status: 'invalid', reason: 'unknown-decision' } : !who ? { status: 'invalid', reason: 'unknown-person' } : !item ? { status: 'invalid', reason: 'unknown-item' } : null;
          if (!res) { const ok = canDecide(c, item.workflowId, p.stage || 'decide', item, who.id, t); res = ok.ok ? { status: 'valid' } : { status: 'invalid', reason: ok.reason }; }
          if (res.status === 'valid') count(p.itemKey, { byId: who.id, decision, stage: p.stage || 'decide', via: 'flow', eventId: e.id });
          return { email, personId: who ? who.id : null, ...res };
        });
        (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [], eventId: e.id, checked };
        break;
      }
    }
  });
  return c;
}

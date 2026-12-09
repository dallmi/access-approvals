import { DEFAULT_SETTINGS, norm, list } from './util.js';
import { defineWorkflow, migrateRole, defVersionAt } from './workflows.js';
import { resolveIdentity } from './identity.js';
import { itemKey } from './access.js';
import { canDecide } from './rules.js';

export const CONFIG_TYPES = ['workspace_initialized', 'settings_set', 'workflow_upsert', 'source_upsert', 'source_remove', 'person_upsert', 'person_remove', 'role_upsert', 'role_remove', 'alias_set', 'alias_remove'];

// Timestamps from different clocks (client `at`, stamp `created`, import `importedAt`) in one comparable form.
const lowerFlowMail = s => String(s == null ? '' : s).trim().toLowerCase();
const isoTime = s => { const t = Date.parse(s); return isNaN(t) ? String(s == null ? '' : s) : new Date(t).toISOString(); };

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
  return { ...r, key, workflowId, defVersion: defVersionAt(c, workflowId, latest.importedAt) };
}

// events -> State. `workflows` = bundled definitions (version 1 each); workflow_upsert and the legacy settings
// requiredApprovals/approvalMode add versions on top. `stamps`: eventId -> stamp file; `mode`: "stamp" (default,
// fails closed: no stamp = not counted) | "author" | "demo" (see identity.js). `imports`: the decisions are
// judged against the import latest at their time.
// Two passes: (1) identity, in (at, id) order with people as of that position (Task 5); (2) configuration and
// rules in (rule time, id) order, where rule time = stamp `created` (server clock) for verified events, else `at`.
export function replay(events, workflows, stamps = {}, mode = 'stamp', imports = []) {
  mode = mode || 'stamp';
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: {}, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {}, workflows: {}, invalid: [], identity: {}, validity: {}, counted: {}, uncounted: {} };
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

  // pass 1: who signed in, with people as of the event's (at, id) position, so later e-mail changes never
  // re-attribute it; an id shared by several events is never trusted, whatever the arrival order
  const people = {};
  [...events].sort((a, b) => a.at.localeCompare(b.at) || tie(a, b)).forEach(e => {
    const p = e.payload || {};
    if (e.type === 'person_upsert') people[p.id] = p; else if (e.type === 'person_remove') delete people[p.id];
    c.identity[e.id] = dup.has(e.id) && mode !== 'demo' ? { status: 'conflict', email: null, personId: null, labelMismatch: false, time: e.at } : resolveIdentity({ people }, e, (stamps || {})[e.id], mode);
  });

  // pass 2: state and rules at rule time
  const importsBySource = {};
  (imports || []).forEach(i => (importsBySource[i.sourceId] = importsBySource[i.sourceId] || []).push(i));
  Object.values(importsBySource).forEach(a => a.sort((x, y) => isoTime(x.importedAt).localeCompare(isoTime(y.importedAt))));
  const ruleTime = e => { const id = c.identity[e.id]; return isoTime(id && id.status === 'verified' ? id.time : e.at); };
  const mark = (e, v, errors) => {
    c.validity[e.id] = v;
    c.invalid = c.invalid.filter(x => x.eventId !== e.id || x.type !== e.type);
    if (v.status !== 'valid') c.invalid.push({ eventId: e.id, type: e.type, status: v.status, reason: v.reason, errors: errors || [v.reason || v.status] });
  };
  const count = (key, d) => (c.counted[key] = c.counted[key] || []).push(d);
  const timed = events.map(e => ({ e, t: ruleTime(e) }));
  timed.sort((a, b) => a.t.localeCompare(b.t) || tie(a.e, b.e)).forEach(({ e, t }) => {
    const p = e.payload || {};
    const id = c.identity[e.id];
    // configuration applies regardless of its sign-in for now; who may change it is Task 7 (admin rights)
    if (CONFIG_TYPES.includes(e.type)) mark(e, signinValidity(id) || { status: 'valid' });
    switch (e.type) {
      case 'settings_set': c.settings[p.key] = p.value; if (p.key === 'requiredApprovals' || p.key === 'approvalMode') override(p.key, p.value, e, t); break;
      case 'workflow_upsert': { const r = defineWorkflow(p); if (r.ok) addVersion(p, e, t); else badDefinition(e, r.errors); break; }
      case 'source_upsert': c.sources[p.id] = p; break;
      case 'source_remove': delete c.sources[p.id]; break;
      case 'person_upsert': c.people[p.id] = p; break;
      case 'person_remove': delete c.people[p.id]; break;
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

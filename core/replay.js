import { DEFAULT_SETTINGS, norm } from './util.js';
import { defineWorkflow, migrateRole } from './workflows.js';
import { resolveIdentity } from './identity.js';

// events -> State (configuration). `workflows` = bundled definitions (version 1 each); workflow_upsert and
// the legacy settings requiredApprovals/approvalMode add versions on top.
// `stamps`: eventId -> stamp file (Power Automate identity stamps); `mode`: "demo" | "stamp" | "author" (see identity.js).
export function replay(events, workflows, stamps = {}, mode = 'demo') {
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: {}, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {}, workflows: {}, invalid: [], identity: {} };
  const addVersion = (def, e) => { const w = c.workflows[def.id]; const version = w ? w.versions.length + 1 : 1; (w || (c.workflows[def.id] = { current: null, versions: [] })).versions.push({ version, def, at: e.at, by: e.by, eventId: e.id }); c.workflows[def.id].current = def; };
  (workflows || []).forEach(def => { const r = defineWorkflow(def); if (r.ok) addVersion(JSON.parse(JSON.stringify(def)), { at: '', by: 'bundled', id: null }); else c.invalid.push({ eventId: null, type: 'bundled_workflow', errors: r.errors }); });
  const override = (key, value, e) => {
    const w = c.workflows['access-approvals'];
    if (!w) return;
    const def = JSON.parse(JSON.stringify(w.current));
    if (key === 'approvalMode') def.approvalMode = value; else { const st = def.stages.find(x => x.id === 'decide'); if (st) st.required = Number(value); }
    const r = defineWorkflow(def);
    if (r.ok) addVersion(def, e); else c.invalid.push({ eventId: e.id, type: e.type, errors: r.errors });
  };
  const seen = {}, dup = new Set();
  events.forEach(e => { if (seen[e.id]) dup.add(e.id); seen[e.id] = true; });
  [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).forEach(e => {
    const p = e.payload || {};
    switch (e.type) {
      case 'settings_set': c.settings[p.key] = p.value; if (p.key === 'requiredApprovals' || p.key === 'approvalMode') override(p.key, p.value, e); break;
      case 'workflow_upsert': { const r = defineWorkflow(p); if (r.ok) addVersion(p, e); else c.invalid.push({ eventId: e.id, type: e.type, errors: r.errors }); break; }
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
      case 'decision_recorded': (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push({ decision: p.decision, comment: p.comment, by: e.by, byId: p.byId, at: e.at }); break;
      case 'approval_requested': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).requested = { at: e.at, by: e.by, approverEmails: p.approverEmails || [], eventId: e.id }; break;
      case 'approval_completed': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [] }; break;
    }
    // people as of this event's position in the (at, id) order, so later e-mail changes never re-attribute it;
    // an id shared by several events is never trusted, whatever the arrival order
    c.identity[e.id] = dup.has(e.id) && mode !== 'demo' ? { status: 'conflict', email: null, personId: null, labelMismatch: false, time: e.at } : resolveIdentity(c, e, (stamps || {})[e.id], mode);
  });
  return c;
}

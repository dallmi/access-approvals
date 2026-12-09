import { DEFAULT_SETTINGS, norm } from './util.js';

// events -> State (configuration). `workflows` is reserved for the workflow definitions of later tasks.
export function replay(events, workflows) {
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: {}, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {}, invalid: [] };
  [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).forEach(e => {
    const p = e.payload || {};
    switch (e.type) {
      case 'settings_set': c.settings[p.key] = p.value; break;
      case 'source_upsert': c.sources[p.id] = p; break;
      case 'source_remove': delete c.sources[p.id]; break;
      case 'person_upsert': c.people[p.id] = p; break;
      case 'person_remove': delete c.people[p.id]; break;
      case 'role_upsert': c.roles[p.id] = p; break;
      case 'role_remove': delete c.roles[p.id]; break;
      case 'alias_set': c.aliases[norm(p.alias)] = { alias: p.alias, canonical: p.canonical }; break;
      case 'alias_remove': delete c.aliases[norm(p.alias)]; break;
      case 'note_added': (c.notes[p.itemKey] = c.notes[p.itemKey] || []).push({ text: p.text, by: e.by, at: e.at }); break;
      case 'item_assigned': c.assign[p.itemKey] = { personId: p.personId, by: e.by, at: e.at }; break;
      case 'decision_recorded': (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push({ decision: p.decision, comment: p.comment, by: e.by, byId: p.byId, at: e.at }); break;
      case 'approval_requested': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).requested = { at: e.at, by: e.by, approverEmails: p.approverEmails || [], eventId: e.id }; break;
      case 'approval_completed': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [] }; break;
    }
  });
  return c;
}

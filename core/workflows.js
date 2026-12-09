import { norm, list } from './util.js';

export const ORIGINS = ['mirrored', 'native'];
export const APPROVAL_MODES = ['tool', 'flow'];

// Validates a workflow definition (spec 5.3). Pure: returns the problems, never throws.
export function defineWorkflow(def) {
  const errors = [];
  const d = def && typeof def === 'object' ? def : {};
  if (!d.id || typeof d.id !== 'string') errors.push('missing id');
  if (!d.name || typeof d.name !== 'string') errors.push('missing name');
  if (!d.origin) errors.push('missing origin');
  else if (!ORIGINS.includes(d.origin)) errors.push('unknown origin: ' + d.origin);
  // optional: without it the legacy setting `approvalMode` applies (approvalModeOf)
  if (d.approvalMode != null && !APPROVAL_MODES.includes(d.approvalMode)) errors.push('unknown approval mode: ' + d.approvalMode);
  if (!Array.isArray(d.stages) || !d.stages.length) errors.push('stages must not be empty');
  else {
    const seen = new Set();
    d.stages.forEach((s, i) => {
      if (!s || !s.id) { errors.push(`stage ${i + 1}: missing id`); return; }
      if (seen.has(s.id)) errors.push('duplicate stage id: ' + s.id);
      seen.add(s.id);
      if (!(Number(s.required) >= 1)) errors.push(`stage ${s.id}: required must be at least 1`);
    });
  }
  return { ok: errors.length === 0, errors };
}

// A grant applies to one workflow (and optionally one stage) and matches item fields.
// Each field in `match` is "*" or a list of values; an item without a value for the field
// matches only when the grant says `missing: 'match'` (set by the migration of old roles, which treated
// requests without request type/platform that way); otherwise a missing field means no match.
export function grantMatches(grant, workflowId, stageId, item) {
  if (!grant || grant.workflow !== workflowId) return false;
  if (grant.stage && grant.stage !== stageId) return false;
  const it = item || {};
  return Object.entries(grant.match || {}).every(([field, want]) => {
    if (want === '*') return true;
    const vals = list(want);
    if (vals.includes('*')) return true;
    return (!it[field] && grant.missing === 'match') || (!!it[field] && vals.some(x => norm(x) === norm(it[field])));
  });
}

// Old roles (requestTypes x platforms) become grants on the access-approvals workflow.
export function migrateRole(role) {
  if (Array.isArray(role.grants)) return role;
  const pick = v => { const l = list(v); return l.includes('*') ? '*' : l; };
  return { ...role, grants: [{ workflow: 'access-approvals', stage: 'decide', missing: 'match', match: { requestType: pick(role.requestTypes), platform: pick(role.platforms) } }] };
}

export const workflowOf = (c, id) => (c.workflows && c.workflows[id] ? c.workflows[id].current : null);
// Definition as of a pinned version (items pin the version current at their import); no version = current.
export function defAt(c, id, version) {
  const w = c.workflows && c.workflows[id];
  if (!w) return null;
  return version ? (w.versions[version - 1] ? w.versions[version - 1].def : null) : w.current;
}
export const stageOf = (c, id, stageId, version) => { const w = defAt(c, id, version); return w ? w.stages.find(s => s.id === stageId) || null : null; };
// Without a definition (core called without bundled workflows) the legacy settings still answer.
export const requiredOf = (c, id, stageId, version) => { const s = stageOf(c, id, stageId, version); return Number(s ? s.required : c.settings.requiredApprovals || 1); };
export const approvalModeOf = (c, id, version) => { const w = defAt(c, id, version); return w && w.approvalMode ? w.approvalMode : c.settings.approvalMode; };
// Version of a definition that was current at `at` (ISO timestamp); bundled version 1 counts from the beginning.
export function defVersionAt(c, id, at) {
  const w = c.workflows && c.workflows[id];
  if (!w) return null;
  let v = w.versions[0].version;
  w.versions.forEach(x => { if (x.at <= at) v = x.version; });
  return v;
}
// Separation-of-duty switches of the item's pinned definition; a switch is on unless the definition turns it off.
export function sodOf(c, workflowId, version) {
  const d = defAt(c, workflowId, version);
  const s = (d && d.sod) || {};
  return { noSelfDecision: s.noSelfDecision !== false, onePersonOneStage: s.onePersonOneStage !== false, distinctApprovers: s.distinctApprovers !== false };
}

// Counted decisions (tool and flow) of one item and stage: c.counted[key] = [{ byId, decision, stage, via, eventId }].
export function stageTally(c, workflowId, stageId, key, version) {
  const ds = ((c.counted || {})[key] || []).filter(d => d.stage === stageId);
  const appr = ds.filter(d => d.decision === 'approved').map(d => d.byId);
  const approvals = sodOf(c, workflowId, version).distinctApprovers ? new Set(appr).size : appr.length;
  return { approvals, rejected: ds.some(d => d.decision === 'rejected'), need: requiredOf(c, workflowId, stageId, version) };
}

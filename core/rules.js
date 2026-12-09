import { norm } from './util.js';
import { defVersionAt, sodOf, stageTally } from './workflows.js';
import { approverRoles } from './access.js';

// Decision rules (spec 5.4). Pure: the caller passes the state as of the decision time and the item as the
// import latest at that time. Replay uses this to validate recorded decisions; the UI uses it to offer the buttons.
const lowerMail = s => String(s == null ? '' : s).trim().toLowerCase();

// May `personId` decide on `item` at stage `stageId` at time `at`? Checks in this order: the person and
// their e-mail, self-decision, an earlier decision by the same person, the item still open, a matching role.
export function canDecide(c, workflowId, stageId, item, personId, at) {
  const it = item || {};
  const person = personId ? (c.people || {})[personId] : null;
  if (!person) return { ok: false, reason: 'no-role' };
  if (!lowerMail(person.email)) return { ok: false, reason: 'no-email' };
  const version = it.defVersion || defVersionAt(c, workflowId, at);
  const sod = sodOf(c, workflowId, version);
  const isSelf = n => !!n && (norm(n) === norm(person.name) || lowerMail(n) === lowerMail(person.email));
  if (sod.noSelfDecision && [it.requestedFor, it.requestedBy, it.submittedBy].some(isSelf)) return { ok: false, reason: 'self' };
  const mine = ((c.counted || {})[it.key] || []).filter(d => d.byId === person.id);
  if (sod.distinctApprovers && mine.some(d => d.stage === stageId)) return { ok: false, reason: 'already-decided' };
  if (sod.onePersonOneStage && mine.some(d => d.stage !== stageId && d.decision === 'approved')) return { ok: false, reason: 'already-decided' };
  if (it.status && it.status !== 'pending') return { ok: false, reason: 'item-closed' };
  const t = stageTally(c, workflowId, stageId, it.key, version);
  if (t.rejected || t.approvals >= t.need) return { ok: false, reason: 'item-closed' };
  if (!approverRoles(c, workflowId, stageId, it, version).some(r => (person.roles || []).includes(r.id))) return { ok: false, reason: 'no-role' };
  return { ok: true };
}

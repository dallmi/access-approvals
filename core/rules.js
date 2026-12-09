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
  // `parties` (replay): requestedFor/requestedBy of every trusted import of the item up to `at`, so a later import
  // can never erase the self relation
  if (sod.noSelfDecision && [it.requestedFor, it.requestedBy, it.submittedBy, ...(it.parties || [])].some(isSelf)) return { ok: false, reason: 'self' };
  const mine = ((c.counted || {})[it.key] || []).filter(d => d.byId === person.id);
  if (sod.distinctApprovers && mine.some(d => d.stage === stageId)) return { ok: false, reason: 'already-decided' };
  if (sod.onePersonOneStage && mine.some(d => d.stage !== stageId && d.decision === 'approved')) return { ok: false, reason: 'already-decided' };
  if (it.status && it.status !== 'pending') return { ok: false, reason: 'item-closed' };
  const t = stageTally(c, workflowId, stageId, it.key, version);
  if (t.rejected || t.approvals >= t.need) return { ok: false, reason: 'item-closed' };
  if (!approverRoles(c, workflowId, stageId, it, version).some(r => (person.roles || []).includes(r.id))) return { ok: false, reason: 'no-role' };
  return { ok: true };
}

// Admin rights (spec 5.5). The built-in role `admin` is always present and cannot be removed or redefined;
// it grants no decisions, only the right to write configuration events.
export const ADMIN_ROLE = 'admin';
export const builtInAdminRole = () => ({ id: ADMIN_ROLE, name: 'Admin', description: 'May change the configuration', builtIn: true, grants: [] });

// The built-in role `importer` (spec 10, rule R14): an import counts only if its signer holds it at the import's rule
// time. It grants no decisions and no configuration; admin does not imply it.
export const IMPORTER_ROLE = 'importer';
export const builtInImporterRole = () => ({ id: IMPORTER_ROLE, name: 'Importer', description: 'May import exports from source tools', builtIn: true, grants: [] });

// Does a person with `email` hold importer? The caller passes the state as of `at` (replay: the import's rule time).
export function isImporter(c, email, at) {
  const em = lowerMail(email);
  return !!em && !!(c.roles || {})[IMPORTER_ROLE] && Object.values(c.people || {}).some(p => lowerMail(p.email) === em && (p.roles || []).includes(IMPORTER_ROLE));
}

// Bootstrap e-mails valid at `at` (state.admin.bootstrap = [{ email, from, until }], ISO or null; from <= at < until).
export function bootstrapAdminsAt(c, at) {
  const t = String(at == null ? '' : at);
  return ((c.admin || {}).bootstrap || []).filter(b => (!b.from || b.from <= t) && (!b.until || t < b.until)).map(b => b.email);
}

// Does `personId` hold admin at `at`? The caller passes the state as of `at` (replay: the rule time of the event,
// normalised ISO). Admin = the role `admin`, or (stamp mode) an e-mail with an entry in the protected bootstrap file
// that is valid at `at`. An admin needs an e-mail: without one their configuration could never be verified.
export function isAdmin(c, personId, at) {
  const person = personId ? (c.people || {})[personId] : null;
  const email = person ? lowerMail(person.email) : '';
  if (!email) return false;
  return ((person.roles || []).includes(ADMIN_ROLE) && !!(c.roles || {})[ADMIN_ROLE]) || bootstrapAdminsAt(c, at).includes(email);
}

// Everyone who can still administer at `at`: people holding admin, valid bootstrap e-mails without a record yet,
// and the author-mode bootstrap e-mail while no record carries it yet.
export function adminCount(c, at) {
  const people = Object.values(c.people || {});
  const holders = Object.keys(c.people || {}).filter(id => isAdmin(c, id, at)).length;
  const unrecorded = [...new Set(bootstrapAdminsAt(c, at))].filter(em => !people.some(p => lowerMail(p.email) === em)).length;
  return holders + unrecorded + (c.admin && c.admin.email && !c.admin.bound ? 1 : 0);
}

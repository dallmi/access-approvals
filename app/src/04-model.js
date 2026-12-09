/* =========================================================================
   State: events are replayed into configuration; imports give the records
   ========================================================================= */
let store = null;
const data = { events: [], imports: [], stamps: {} };  // stamps: eventId -> identity stamp (folder mode)
let cfg = null, view = null;
const BUNDLED_WORKFLOWS = [];  // filled by scripts/build_app.py from workflows/*.json
const ui = { tab: 'overview', f: {}, sort: {}, drawer: null, showAll: false, sheet: 0 };

const me = () => cfg && cfg.people[localStorage.getItem('aa_me') || ''] || null;
function canDecide(req, person) {
  if (!person || flowMode() || req.status !== 'pending' || ['approved', 'rejected', 'sent'].includes(req.local.state)) return false;
  if ([req.requestedFor, req.requestedBy].some(n => n && norm(n) === norm(person.name))) return false;
  if (req.local.list.some(d => d.byId === person.id)) return false;
  return approverRoles(cfg, 'access-approvals', 'decide', req).some(r => (person.roles || []).includes(r.id));
}

function derive() {
  cfg = replay(data.events, BUNDLED_WORKFLOWS, data.stamps, store ? store.identity : 'demo');
  view = deriveAccess(cfg, data.imports, new Date());
  return view;
}

/* =========================================================================
   Writing: events, imports, digest
   ========================================================================= */
async function emit(type, payload, opts) {
  const p = me();
  const e = { id: uid(), type, at: new Date().toISOString(), by: (opts && opts.by) || (p ? p.name : 'unknown'), payload };
  await store.writeEvent(e);
  data.events.push(e);
  if (!opts || !opts.silent) { refresh(); scheduleDigest(); }
  return e;
}
let digestTimer = null;
function scheduleDigest() { if (store && store.shared) { clearTimeout(digestTimer); digestTimer = setTimeout(writeDigest, 1500); } }
async function writeDigest() { try { await store.writeDigest(buildDigest(cfg, view, new Date(), me() ? me().name : 'unknown')); } catch (e) { console.warn('digest', e); } }


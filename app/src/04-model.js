/* =========================================================================
   State: events are replayed into configuration; imports give the records
   ========================================================================= */
let store = null;
const data = { events: [], imports: [], stamps: {} };  // stamps: eventId -> identity stamp (folder mode)
let cfg = null, view = null;
const BUNDLED_WORKFLOWS = [];  // filled by scripts/build_app.py from workflows/*.json
const ui = { tab: 'overview', f: {}, sort: {}, drawer: null, showAll: false, sheet: 0 };

const me = () => cfg && cfg.people[localStorage.getItem('aa_me') || ''] || null;
// The rules are core canDecide (judged now, against the current import); the UI adds what only the UI knows:
// flow mode and a sent request take decisions out of the tool, and a decision awaiting its stamp blocks a second one.
function decideCheck(req, person) {
  if (!person) return { ok: false, reason: 'no-person' };
  if (flowMode() || ['approved', 'rejected', 'sent'].includes(req.local.state)) return { ok: false, reason: 'item-closed' };
  if ((req.uncounted || []).some(d => d.byId === person.id && d.status === 'pending')) return { ok: false, reason: 'awaiting' };
  return canDecide(cfg, 'access-approvals', 'decide', req, person.id, new Date().toISOString());
}
const mayDecide = (req, person) => decideCheck(req, person).ok;

function derive() {
  cfg = replay(data.events, BUNDLED_WORKFLOWS, data.stamps, store ? store.identity : 'demo', data.imports);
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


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
// Every write goes through run(): execute() (core) checks the command and returns what to write; emit() is only the
// low-level writer for the events it returns. The UI never builds an event itself.
const actor = () => { const p = me(); return { id: p ? p.id : null, name: p ? p.name : 'unknown', email: p ? p.email || null : (store && store.user && store.user.Email) || null, kind: 'person' }; };
const SETUP_ACTOR = { id: null, name: 'setup', email: null, kind: 'person' };
async function emit(e) { await store.writeEvent(e); data.events.push(e); }
// o.silent: no refresh (the caller refreshes once after a batch); o.setup: the workspace set-up routine (see execute.js).
// Returns the execute result; on { error } it shows the message as a toast and writes nothing.
async function run(command, o = {}) {
  const r = execute({ cfg, view }, o.setup ? SETUP_ACTOR : actor(), command, { now: new Date().toISOString(), newId: uid, setup: !!o.setup });
  if (r.error) { toast(r.error); return r; }
  for (const e of r.events) await emit(e);
  for (const i of r.imports || []) { await store.writeImport(i); data.imports.push(i); }
  if (!o.silent) { refresh(); scheduleDigest(); }
  return r;
}
// A batch (settings, configuration file): stops at the first refused command; true when all were written.
async function runAll(commands, o = {}) {
  for (const c of commands) if ((await run(c, { ...o, silent: true })).error) return false;
  return true;
}
let digestTimer = null;
function scheduleDigest() { if (store && store.shared) { clearTimeout(digestTimer); digestTimer = setTimeout(writeDigest, 1500); } }
async function writeDigest() { try { await store.writeDigest(buildDigest(cfg, view, new Date(), me() ? me().name : 'unknown')); } catch (e) { console.warn('digest', e); } }


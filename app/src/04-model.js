/* =========================================================================
   State: events are replayed into configuration; imports give the records
   ========================================================================= */
let store = null;
const data = { events: [], imports: [], stamps: {} };  // stamps: eventId -> identity stamp (folder mode)
let cfg = null, view = null;
const BUNDLED_WORKFLOWS = [];  // filled by scripts/build_app.py from workflows/*.json
const ui = { tab: 'overview', f: {}, sort: {}, drawer: null, showAll: false, sheet: 0 };

const me = () => cfg && cfg.people[localStorage.getItem('aa_me') || ''] || null;
// The checks of the decide command (core checkDecide: pinned approval mode, sent to the flow, closed, an own
// decision awaiting its stamp, then canDecide), so the buttons the UI offers and the command always agree.
function decideCheck(req, person) {
  if (!person) return { ok: false, reason: 'no-person' };
  return checkDecide(cfg, req, person.id, req.workflowId || 'access-approvals', 'decide', new Date().toISOString());
}
// metrics for the Overview; the clock is read here, core stays pure
const metricsNow = () => metrics(cfg, view, new Date());
const mayDecide = (req, person) => decideCheck(req, person).ok;

function derive() {
  cfg = replay(data.events, BUNDLED_WORKFLOWS, data.stamps, store ? store.identity : 'demo', data.imports);
  // the display uses State.imports: in folder mode the content the stamp carries (R13) instead of a changed file
  view = deriveAccess(cfg, cfg.imports, new Date());
  return view;
}

/* =========================================================================
   Writing: events, imports, digest
   ========================================================================= */
// Every write goes through run(): execute() (core) checks the command and returns what to write; emit() is only the
// low-level writer for the events it returns. The UI never builds an event itself.
const actor = () => { const p = me(); return { id: p ? p.id : null, name: p ? p.name : 'unknown', email: p ? p.email || null : (store && store.user && store.user.Email) || null, kind: 'person' }; };
const SETUP_ACTOR = { id: null, name: 'setup', email: null, kind: 'person' };
// In list mode SharePoint says who is signed in: the admin check for configuration uses that account (and the person
// carrying its e-mail), not the "You are" label. Folder mode cannot know the sign-in before the stamp: the label it is.
function configActor() {
  const a = actor();
  if (!store || store.identity !== 'author' || !store.user) return a;
  const em = norm(store.user.Email || ''), p = em && Object.values(cfg.people).find(x => norm(x.email || '') === em);
  return { ...a, id: p ? p.id : null, email: store.user.Email || null };
}
const isConfig = c => CONFIG_TYPES.includes(c.type) || (c.type === 'import' && !!c.source);
async function emit(e) { await store.writeEvent(e); data.events.push(e); }
// o.silent: no refresh (the caller refreshes once after a batch); o.setup: the workspace set-up routine (see execute.js).
// Returns the execute result; on { error } it shows the message as a toast and writes nothing.
async function run(command, o = {}) {
  const r = execute({ cfg, view }, o.setup ? SETUP_ACTOR : isConfig(command) ? configActor() : actor(), command, { now: new Date().toISOString(), newId: uid, setup: !!o.setup });
  if (r.error) { toast(r.error); return r; }
  for (const e of r.events) await emit(e);
  for (const i of r.imports || []) { await store.writeImport(i); data.imports.push(i); }
  if (!o.silent) { refresh(); scheduleDigest(); }
  return r;
}
// A batch (settings, configuration file, workflow screen): every command is checked first (core executeAll);
// if any is refused nothing is written. True when all were written.
async function runAll(commands, o = {}) {
  if (!commands.length) return true;
  const r = executeAll({ cfg, view }, o.setup ? SETUP_ACTOR : commands.some(isConfig) ? configActor() : actor(), commands, { now: new Date().toISOString(), newId: uid, setup: !!o.setup });
  if (r.error) { toast(commands.length > 1 ? 'Nothing saved: ' + r.error : r.error); return false; }
  for (const e of r.events) await emit(e);
  for (const i of r.imports) { await store.writeImport(i); data.imports.push(i); }
  return true;
}
// May "You are" change the configuration? The friendly check of execute (replay decides what counts). Demo mode
// has no admins: everything stays editable there.
const canConfigure = () => !store || store.identity === 'demo' || mayConfigure(cfg, configActor(), new Date().toISOString(), false);
let digestTimer = null, lastDigest = null;
function scheduleDigest() { if (store && store.shared) { clearTimeout(digestTimer); digestTimer = setTimeout(writeDigest, 1500); } }
// Several clients poll the same store: write only when the content (all but generatedAt/generatedBy) differs from
// the last digest this client wrote, so an unchanged state causes no OneDrive or SharePoint write.
const digestContent = ({ generatedAt, generatedBy, ...rest }) => JSON.stringify(rest);
async function writeDigest() {
  try {
    const d = buildDigest(cfg, view, new Date(), me() ? me().name : 'unknown'), key = digestContent(d);
    if (key === lastDigest) return;
    await store.writeDigest(d); lastDigest = key;
  } catch (e) { console.warn('digest', e); }
}


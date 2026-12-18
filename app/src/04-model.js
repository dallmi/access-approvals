/* =========================================================================
   State: events are replayed into configuration; imports give the records
   ========================================================================= */
let store = null;
const data = { events: [], imports: [], stamps: {}, flowLog: null };  // stamps: eventId -> identity stamp (folder mode); flowLog: core/flowlog.js
// Show the test runs of the reminder flows as if they were sent (this browser only, never written anywhere)
const showFlowTests = () => localStorage.getItem('aa_flow_tests') === '1';
let flowInfo = applyFlowLog({ reminders: [], lastReminded: {} }, null, null, false);
let cfg = null, view = null;
const BUNDLED_WORKFLOWS = [];  // filled by scripts/build_app.py from workflows/*.json
const ui = { tab: 'home', f: {}, sort: {}, drawer: null, showAll: false, sheet: 0, rejecting: null, pending: null, more: false, navMore: false, cycle: null, rows: [], tlOpen: null, acctMore: false, send: null, sel: new Set() };

const me = () => cfg && cfg.people[localStorage.getItem('aa_me') || ''] || null;

/* Who sits here (spec 5.6). The page runs from disk and cannot ask Microsoft 365, so it learns the sign-in from its
   own files: the id of every event this browser writes is remembered (aa_sent); once the identity flow has stamped
   one of them, that stamp's sign-in is this browser's person. The result is kept per workspace (aa_signin), so after
   a restart the tool knows the person at once. A browser that never wrote here writes one marker event
   (`sign_in_check`, no effect on any state) so there is something to stamp. This only drives what is shown: every
   decision and configuration change is still judged by its own stamp in replay. */
const mailOf = s => String(s == null ? '' : s).trim().toLowerCase();
const wsKey = () => (store ? store.mode + ':' + store.label + (store.wsId ? '@' + store.wsId : '') : '');   // wsId: workspace.json's creation time, so two folders of the same name stay apart
const lsMap = k => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { return {}; } };
const lsPut = (k, fn) => { const m = lsMap(k); fn(m); try { localStorage.setItem(k, JSON.stringify(m)); } catch {} };
const ownIds = () => lsMap('aa_sent')[wsKey()] || [];
const signedInEmail = () => !store ? '' : store.identity === 'author' ? mailOf((store.user || {}).Email) : store.identity === 'stamp' ? mailOf((lsMap('aa_signin')[wsKey()] || {}).email) : '';
function syncIdentity() {
  if (!store || !cfg || store.identity === 'demo') return;
  if (store.identity === 'stamp') {
    const ids = ownIds();
    for (let i = ids.length - 1; i >= 0; i--) {   // the newest confirmed file of this browser says who signs in here
      const id = cfg.identity[ids[i]];
      if (!id || id.status !== 'verified' || !id.email) continue;
      if (signedInEmail() !== mailOf(id.email)) lsPut('aa_signin', m => { m[wsKey()] = { email: mailOf(id.email), at: new Date().toISOString() }; });
      break;
    }
  }
  const em = signedInEmail();
  if (!em) return;   // not known yet: the name chosen under "You are" stays a preview
  const p = Object.values(cfg.people).find(x => mailOf(x.email) === em);
  if (p) { if (localStorage.getItem('aa_me') !== p.id) localStorage.setItem('aa_me', p.id); }
  else localStorage.removeItem('aa_me');
}
// demo: a persona picked freely · verified: the confirmed sign-in is a person · unlisted: confirmed, but nobody
// carries that address · pending: not confirmed yet (the chosen name is a preview)
function whoState() {
  if (!store) return { kind: 'none' };
  if (store.identity === 'demo') return { kind: 'demo', person: me() };
  const em = signedInEmail();
  if (!em) return { kind: 'pending', person: me() };
  return me() ? { kind: 'verified', email: em, person: me() } : { kind: 'unlisted', email: em };
}
// minutes the oldest own file has been waiting for its stamp (null: nothing waits)
function signInWaitMin() {
  const own = new Set(ownIds());
  const at = data.events.filter(e => own.has(e.id) && (cfg.identity[e.id] || {}).status === 'pending').map(e => Date.parse(e.at)).filter(t => !isNaN(t));
  return at.length ? Math.round((Date.now() - Math.min(...at)) / 60000) : null;
}
async function ensureSignInCheck() {
  if (!store || store.identity !== 'stamp' || signedInEmail()) return;
  const have = new Set(data.events.map(e => e.id));
  if (ownIds().some(id => have.has(id))) return;   // one of this browser's files is already on its way to a stamp
  await emit({ id: uid(), type: 'sign_in_check', at: new Date().toISOString(), by: me() ? me().name : 'unknown', payload: {} });
}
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
  flowInfo = applyFlowLog(cfg, view, data.flowLog, showFlowTests());
  syncIdentity();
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
async function emit(e) { await store.writeEvent(e); data.events.push(e); if (store.identity === 'stamp') lsPut('aa_sent', m => { m[wsKey()] = [...(m[wsKey()] || []), e.id].slice(-40); }); }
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


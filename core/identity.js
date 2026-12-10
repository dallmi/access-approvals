import { norm } from './util.js';

// Who really acted. mode "stamp": a Power Automate flow stamps every event file with the SharePoint sign-in
// (stamps/<eventId>.json). mode "author": the lists adapter supplies event.account. mode "demo": no sign-in.
// event._file (set by FolderStore, never persisted) is the file name the event was read from. Computes only; which actions count is decided elsewhere (decision validation, admin rights).
const mail = s => String(s == null ? '' : s).trim().toLowerCase();

function personByEmail(state, email) {
  if (!email) return null;
  return Object.values(state.people || {}).find(p => mail(p.email) === email) || null;
}

// The person the event's label names. An agent writes for its principal (MCP desk: `actor: { kind: 'agent', for }`,
// `by: "<agent> (for <name>)"`): when `actor.for` is a person and the label ends with "(for <that person's name>)",
// the principal is named, so the label matches exactly when the principal signed. This only sets labelMismatch
// (the display); who counts is always the stamp's sign-in. Else payload.byId if present, else the person whose
// name equals event.by.
function namedPerson(state, event) {
  const p = event.payload || {};
  const people = Object.values(state.people || {});
  const a = event.actor;
  if (a && typeof a === 'object' && a.kind === 'agent' && a.for) {
    const principal = people.find(x => x.id === a.for);
    if (principal && norm(event.by).endsWith(norm(`(for ${principal.name})`))) return principal;
  }
  if (p.byId) return people.find(x => x.id === p.byId) || null;
  return people.find(x => norm(x.name) === norm(event.by)) || null;
}

// `bodied`: the stamp carries the file's content as the flow read it at creation (ruling R13, `stamp.event` /
// `stamp.import`); the caller then passes that content as `event`. A later change to the file (other editor,
// new version, file replaced) cannot touch that content, so it is only flagged (`changed`), not `tampered`.
// Without a body (older stamps) a changed file is `tampered`, as before.
export function resolveIdentity(state, event, stamp, mode, bodied = false) {
  const out = { status: 'pending', email: null, personId: null, labelMismatch: false, time: event.at };
  if (mode === 'demo') return { ...out, status: 'demo' };
  let email;
  if (mode === 'author') {
    email = mail(event.account);
    if (!email) return out;
  } else {
    if (!stamp) return out;
    // a stamp names the file it was made for; an event copied under another file name must not inherit it
    if (stamp.fileName !== event._file) return { ...out, status: 'conflict' };
    email = mail(stamp.createdBy);
    out.email = email || null;
    // without a readable server `created` the event could only be timed by the client clock: not trusted
    if (!email || !stamp.created || isNaN(Date.parse(stamp.created))) return { ...out, status: 'tampered' };
    const changed = mail(stamp.modifiedBy) !== email || String(stamp.versionLabel) !== '1.0' || stamp.replaced === true;
    if (changed && !bodied) return { ...out, status: 'tampered' };
    if (changed) out.changed = true;
    out.time = stamp.created;
  }
  const person = personByEmail(state, email);
  out.status = 'verified';
  out.email = email;
  out.personId = person ? person.id : null;
  if (person) { const named = namedPerson(state, event); out.labelMismatch = !named || named.id !== person.id; }
  return out;
}

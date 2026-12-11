import { defineWorkflow, approvalModeOf, requiredOf } from './workflows.js';
import { canDecide, isAdmin, isImporter, bootstrapAdminsAt, ADMIN_ROLE, IMPORTER_ROLE } from './rules.js';
import { approverEmailsFor } from './digest.js';
import { list, normEmail, EMAIL_RE } from './util.js';

// The command layer (spec 5.7): every write goes through execute(). The browser uses it now, an MCP server later.
// Pure: it returns what should be written and never writes. Replay stays the authority on what counts; execute is
// the early, friendly check, made with the actor's CLAIMED identity (the sign-in stamp does not exist yet).
//
//   execute(state, actor, command, { now, newId }) -> { events, imports? } | { error }
//   state   = { cfg, view }: the replayed State and deriveAccess() of it (view is only needed for item commands)
//   actor   = { id, name, email, kind: 'person' | 'agent' | 'flow' }; `id` is the person record, `name` becomes `by`
//   command = { type, ...fields }; now = ISO string; newId = () => string (the caller owns ids and the clock)
//   opts.setup = true: the caller is the workspace set-up routine; it writes the first configuration before any
//   admin exists, so the claimed-admin check is skipped (replay still decides whether it counts)
//
// Commands: decide, comment, assign, send_to_flow, import, and one per configuration event type (CONFIG_COMMANDS);
// a configuration command's fields (all but `type`) are the event payload.
const AGENT_ERROR = 'agents may not decide or configure';
const NOT_ADMIN = 'only admins may change the configuration';
const NOT_IMPORTER = 'only Importers may import';
const FLOW_ERROR = 'approvals for this workflow are decided via Power Automate';
const lower = s => String(s == null ? '' : s).trim().toLowerCase();
const fail = error => ({ error });

const REASONS = {
  self: 'you cannot decide on your own request',
  'already-decided': 'you have already decided on this request',
  'item-closed': 'this request is already closed',
  'no-role': 'you do not hold a role that may decide here',
  'no-email': 'your person record has no e-mail address'
};

const builtIn = id => ([ADMIN_ROLE, IMPORTER_ROLE].includes(id) ? `the ${id} role is built-in` : null);

// Validation of the configuration commands (light: replay re-checks everything). Returns an error string or null.
const CONFIG_COMMANDS = {
  workspace_initialized: () => null,
  settings_set: (p) => (!p.key ? 'settings key is required'
    : p.key === 'reminderTestRecipient' && String(p.value == null ? '' : p.value).trim() && !EMAIL_RE.test(String(p.value).trim()) ? 'the test address must be one e-mail address'
    : p.key === 'reminderHeadOfTeam' && list(p.value).some(x => !EMAIL_RE.test(x)) ? 'the head of team must be an e-mail address'
    : (p.key === 'reminderEscalation' || p.key === 'reminderSendNow') && !['on', 'off'].includes(p.value) ? 'choose on or off'
    : p.key === 'reminderLevel3Days' && !(Number(p.value) >= 1) ? 'level 3 needs at least 1 day' : null),
  workflow_upsert: (p) => { const r = defineWorkflow(p); return r.ok ? null : r.errors.join('; '); },
  source_upsert: (p) => (!p.id || !p.name ? 'source needs an id and a name' : null),
  source_remove: (p) => (!p.id ? 'source id is required' : null),
  // spec 5.6: deciding and administering need an e-mail (the sign-in is matched by it)
  person_upsert: (p) => (!p.id || !String(p.name || '').trim() ? 'person needs an id and a name' : list(p.roles).length && !lower(p.email) ? 'a person holding a role needs an e-mail address' : null),
  person_remove: (p, c) => (!p.id || !c.people[p.id] ? 'unknown person' : null),
  role_upsert: (p) => (builtIn(p.id) ? builtIn(p.id) : !p.id || !String(p.name || '').trim() ? 'role needs an id and a name' : null),
  role_remove: (p) => (builtIn(p.id) ? builtIn(p.id) : !p.id ? 'role id is required' : null),
  alias_set: (p) => (!p.alias || !p.canonical ? 'alias and canonical name are required' : null),
  alias_remove: (p) => (!p.alias ? 'alias is required' : null),
  recipients_set: (p) => (!p.accountKey ? 'account key is required' : !Array.isArray(p.to) || p.to.some(x => !x || !(String(x.group || '').trim() || EMAIL_RE.test(lower(x.email)))) ? 'each recipient needs an e-mail address or a group' : null),
  recipients_reset: (p) => (!p.accountKey ? 'account key is required' : null),
  group_upsert: (p, c) => (!/^[a-z0-9-]+$/.test(String(p.id || '')) ? 'group needs an id (lower-case letters, digits, hyphens)'
    : !String(p.name || '').trim() ? 'group needs a name'
    : !Array.isArray(p.members) || p.members.some(x => !x || !EMAIL_RE.test(lower(x.email))) ? 'each member needs an e-mail address'
    : Object.values((c && c.groups) || {}).some(g => g.id !== p.id && lower(g.name) === lower(p.name)) ? 'a group with this name exists' : null),
  group_remove: (p, c) => {
    if (!p.id) return 'group id is required';
    const used = Object.values((c && c.recipientOverrides) || {}).filter(o => (o.to || []).some(x => x.group === p.id));
    return used.length ? 'group is used by: ' + used.map(o => o.label || 'an account').join(', ') : null;
  }
};

// May this actor write configuration? Mirrors replay's rule at `now`: admin role, bootstrap e-mail, or the
// author-mode bootstrap e-mail. Demo mode has no admins (replay lets everything through). An empty workspace has
// nobody yet to check against; its first person record is made by whoever sets it up (replay checks the sign-in).
export function mayConfigure(c, actor, now, setup) {
  if (setup || c.admin.via === 'demo') return true;
  const person = actor.id ? c.people[actor.id] : null;
  if (person && isAdmin(c, person.id, now)) return true;
  const email = lower(person ? person.email : actor.email);
  if (email && bootstrapAdminsAt(c, now).includes(email)) return true;
  if (email && !c.admin.bound && c.admin.email && email === c.admin.email) return true;
  return !actor.id && !Object.keys(c.people).length;
}

export function execute(state, actor, command, { now, newId, setup } = {}) {
  const c = (state || {}).cfg, view = (state || {}).view;
  const cmd = command || {}, who = actor || {};
  const type = cmd.type;
  const event = payload => ({ id: newId(), type: ({ comment: 'note_added', assign: 'item_assigned', decide: 'decision_recorded', send_to_flow: 'approval_requested', remind_now: 'reminder_requested' })[type] || type, at: now, by: who.name || 'unknown', payload });
  const item = () => (view && view.byKey ? view.byKey.get(cmd.itemKey) : null) || null;
  const config = Object.prototype.hasOwnProperty.call(CONFIG_COMMANDS, type);
  if (!config && !['decide', 'comment', 'assign', 'send_to_flow', 'remind_now', 'import'].includes(type)) return fail('unknown command: ' + type);

  // agents and flows never decide or configure, whatever else is true
  if ((type === 'decide' || config) && who.kind && who.kind !== 'person') return fail(who.kind === 'agent' ? AGENT_ERROR : 'flows may not decide or configure');

  // assign, send_to_flow and import are for people only (comment stays open to agents)
  if (['assign', 'send_to_flow', 'remind_now', 'import'].includes(type) && who.kind && who.kind !== 'person') return fail('only people may do this');

  if (config) {
    if (!mayConfigure(c, who, now, setup)) return fail(NOT_ADMIN);
    const payload = { ...cmd }; delete payload.type;
    const err = CONFIG_COMMANDS[type](payload, c);
    return err ? fail(err) : { events: [event(payload)] };
  }

  if (type === 'import') {
    const snap = cmd.snapshot || {}, events = [];
    // a changed source is configuration (admin); the import itself needs `importer` (R14, mirrors replay at `now`
    // with the claimed identity). Demo mode and the set-up routine are exempt.
    if (cmd.source && !mayConfigure(c, who, now, setup)) return fail(NOT_ADMIN);
    const person = who.id ? c.people[who.id] : null;
    if (!setup && c.admin.via !== 'demo' && !(person && isImporter(c, person.email, now))) return fail(NOT_IMPORTER);
    if (cmd.source) {
      const err = CONFIG_COMMANDS.source_upsert(cmd.source);
      if (err) return fail(err);
      events.push({ id: newId(), type: 'source_upsert', at: now, by: who.name || 'unknown', payload: cmd.source });
    }
    if (!c.sources[snap.sourceId] && !(cmd.source && cmd.source.id === snap.sourceId)) return fail('unknown source');
    if (!Array.isArray(snap.records)) return fail('import has no records');
    return { events, imports: [{ ...snap, id: newId(), importedAt: now, importedBy: who.name || 'unknown' }] };
  }

  const it = item();
  if (!it) return fail('unknown item');

  if (type === 'comment') {
    const text = String(cmd.text == null ? '' : cmd.text).trim();
    return text ? { events: [event({ itemKey: cmd.itemKey, text })] } : fail('write a note first');
  }
  if (type === 'assign') {
    const personId = cmd.personId || '';
    return personId && !c.people[personId] ? fail('unknown person') : { events: [event({ itemKey: cmd.itemKey, personId })] };
  }
  if (type === 'send_to_flow') {
    if (it.flow && (it.flow.requested || it.flow.completed)) return fail('already sent to approvers');
    if (it.local && ['approved', 'rejected'].includes(it.local.state)) return fail('this request is already decided');
    const emails = approverEmailsFor(c, it);
    if (!emails.length) return fail('no approver email found');
    return { events: [event({
      itemKey: it.key, requestId: it.requestId || '', account: it.accountName, platform: it.platform || '', requestType: it.requestType || '',
      requestedFor: it.requestedFor || '', requestedBy: it.requestedBy || '', requestedAt: it.requestedAt || '', ageDays: it.age,
      approverRoles: it.roles.map(r => r.name), approverEmails: emails, requiredApprovals: requiredOf(c, it.workflowId || 'access-approvals', 'decide', it.defVersion), sourceName: it.sourceName
    })] };
  }

  // A reminder by hand for one rotation account: admins and Importers, when the team switched it on (the flow that
  // sends it has to exist). The event carries everything the flow needs, so it reads no other file. With the test
  // address set, the mail goes there only (fail closed, as in the weekly reminders).
  if (type === 'remind_now') {
    if (it.kind !== 'rotation') return fail('reminders are for password rotations');
    if (c.settings.reminderSendNow !== 'on') return fail('sending a reminder by hand is switched off (Settings › Rotation reminders)');
    const person = who.id ? c.people[who.id] : null;
    if (!setup && c.admin.via !== 'demo' && !(mayConfigure(c, who, now, setup) || (person && isImporter(c, person.email, now)))) return fail('only admins and Importers may send a reminder by hand');
    if (!it.due) return fail('this account has no due date');
    const mails = x => [...new Set(list(x).map(normEmail).filter(Boolean))];
    let to = mails(cmd.to), cc = mails(cmd.cc).filter(x => !to.includes(x));
    if (!to.length) return fail('choose who gets the reminder');
    if ([...to, ...cc].some(x => !EMAIL_RE.test(x))) return fail('every recipient must be an e-mail address');
    const testRecipient = String(c.settings.reminderTestRecipient == null ? '' : c.settings.reminderTestRecipient).trim(), test = !!testRecipient;
    const wouldGoTo = test ? to.join(', ') + (cc.length ? ' · cc ' + cc.join(', ') : '') : '';
    if (test) { if (!EMAIL_RE.test(testRecipient)) return fail('the test address is not one e-mail address'); to = [testRecipient]; cc = []; }
    return { events: [event({
      itemKey: it.key, itemKeys: [it.key], to, cc, note: String(cmd.note == null ? '' : cmd.note).trim().slice(0, 500), test, wouldGoTo, requestedBy: who.name || 'unknown',
      accounts: [{ key: it.key, account: it.accountName, platform: it.platform || '', safe: String(it.safe || '').trim() || null, nextDue: it.due, status: String(it.status == null ? '' : it.status).trim() }]
    })] };
  }

  // decide: in the item's own workflow (its source's); a command naming another one is refused
  const workflow = it.workflowId || 'access-approvals', stage = cmd.stage || 'decide';
  if (cmd.workflow && cmd.workflow !== workflow) return fail('this item belongs to another workflow');
  const person = who.id ? c.people[who.id] : null;
  if (!person) return fail('unknown person');
  if (cmd.decision !== 'approved' && cmd.decision !== 'rejected') return fail('unknown decision');
  const r = checkDecide(c, it, person.id, workflow, stage, now);
  if (!r.ok) return fail(r.error);
  return { events: [event({ itemKey: cmd.itemKey, workflow, stage, decision: cmd.decision, comment: cmd.comment || '', byId: person.id })] };
}

// May `personId` decide on the derived item `it` now? The checks of the decide command, shared with the UI so the
// buttons it offers and the command agree: the approval mode of the definition the item pinned, a request already
// sent to the flow, a closed item, an own decision still awaiting its sign-in check, then the rules (canDecide).
// { ok: true } | { ok: false, reason, error }
export function checkDecide(c, it, personId, workflow, stage, now) {
  const no = (reason, error) => ({ ok: false, reason, error: error || REASONS[reason] || reason });
  if (approvalModeOf(c, workflow, it.defVersion) === 'flow') return no('flow-mode', FLOW_ERROR);
  if (it.flow && (it.flow.requested || it.flow.completed)) return no('sent-to-flow', 'already sent to approvers');
  if (it.local && ['approved', 'rejected'].includes(it.local.state)) return no('item-closed');
  if ((it.uncounted || []).some(d => d.byId === personId && d.status === 'pending')) return no('awaiting', 'your earlier decision is still waiting for its sign-in check');
  const r = canDecide(c, workflow, stage, it, personId, now);
  return r.ok ? { ok: true } : no(r.reason);
}

// A batch (configuration file, settings form, workflow screen): every command is checked against the same state
// before anything is written, so a refused command leaves no partial configuration behind.
// { events, imports } | { error, index } (index of the first refused command)
export function executeAll(state, actor, commands, opts) {
  const events = [], imports = [];
  for (let i = 0; i < (commands || []).length; i++) {
    const r = execute(state, actor, commands[i], opts);
    if (r.error) return { error: r.error, index: i };
    events.push(...r.events); imports.push(...(r.imports || []));
  }
  return { events, imports };
}

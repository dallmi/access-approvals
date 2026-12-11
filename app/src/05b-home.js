/* =========================================================================
   Home: what waits for the person in front of the screen.
   One request has one summary, one status and one action row (reqActions);
   the home queue and the detail drawer both use them.
   ========================================================================= */
const UNDO_MS = 5000;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const reqTitle = it => `${it.requestType || 'Request'} for ${it.requestedFor || '—'}`;
const reqMeta = it => [it.accountName, it.platform, it.requestedBy ? 'requested by ' + it.requestedBy : '', it.requestId].filter(Boolean).join(' · ');
const ageText = it => (it.age == null ? '' : it.age <= 0 ? 'opened today' : `${plural(it.age, 'day')} open`);
const isOld = it => it.status === 'pending' && it.age != null && it.age >= cfg.settings.oldRequestDays;
const byAge = (a, b) => (b.age == null ? -1 : b.age) - (a.age == null ? -1 : a.age);

// The one status of a request in plain words: what was decided, and whether the source tool still shows it open.
function reqStatus(it) {
  if (it.status !== 'pending') return [{ approved: 'p-green', rejected: 'p-red' }[it.status] || 'p-grey', { approved: 'Approved in the source tool', rejected: 'Rejected in the source tool', done: 'Done in the source tool' }[it.status] || 'Other status in the source tool'];
  const l = it.local, where = l.via === 'flow' ? 'in Teams/Outlook' : 'here';
  if (l.state === 'approved') return ['p-green', `Approved ${where} · still open in the source tool`];
  if (l.state === 'rejected') return ['p-red', `Rejected ${where} · still open in the source tool`];
  if (l.state === 'sent') return ['p-blue', 'With the approvers in Teams/Outlook'];
  if (l.state === 'partial') return ['p-bronze', `${l.counted} of ${l.need} approvals`];
  if ((it.uncounted || []).some(d => d.status === 'pending')) return ['p-amber', 'Awaiting confirmation'];   // the same words as on the decision itself and in the import history
  return ['p-amber', 'Waiting for a decision'];
}
const reqStatusPill = it => { const [cls, text] = reqStatus(it); return `<span class="pill ${cls}">${esc(text)}</span>`; };

// What the tool already knows that helps to decide (escaped HTML, most useful first).
function reqContext(it) {
  const out = [], who = it.requestedFor, l = it.local;
  if (l.state === 'partial') out.push(`${l.counted} of ${l.need} approvals so far: ${esc(l.list.filter(d => d.decision === 'approved').map(d => d.by).join(', '))}`);
  if (who && view.access.length) {
    const held = view.access.filter(a => norm(a.person) === norm(who)), same = held.filter(a => a.accountKey === it.accountKey);
    out.push(same.length ? `${esc(who)} already has ${esc(same.map(a => a.accessRole || 'access').join(', '))} on this account${same.some(a => a.bucket === 'expired') ? ' (expired)' : ''}`
      : held.length ? `${esc(who)} has access to ${plural(new Set(held.map(a => a.accountKey)).size, 'other account')}`
      : `${esc(who)} has no access to any account so far`);
  }
  const rot = view.rotations.find(r => r.accountKey === it.accountKey);
  if (rot && (rot.bucket === 'overdue' || rot.bucket === 'week')) out.push(rot.daysLeft < 0 ? `The credentials of this account are ${plural(-rot.daysLeft, 'day')} overdue for rotation` : rot.daysLeft === 0 ? 'The credentials of this account are due for rotation today' : `The credentials of this account are due for rotation in ${plural(rot.daysLeft, 'day')}`);
  const others = view.requests.filter(r => r.status === 'pending' && r.accountKey === it.accountKey && r.key !== it.key).length;
  if (others) out.push(`${plural(others, 'other open request')} for this account`);
  const n = it.notes[it.notes.length - 1];
  if (n) out.push(`Note from ${esc(n.by)}: “${esc(n.text.length > 120 ? n.text.slice(0, 117) + '…' : n.text)}”`);
  return out;
}

// Why this person, and who else could.
function whyMe(it, person) {
  const mine = it.roles.filter(r => (person.roles || []).includes(r.id)).map(r => r.name);
  const others = peopleWithRoles(cfg, it.roles).filter(p => p.id !== person.id).map(p => p.name).sort();
  return `You decide as ${mine.join(', ')}`
    + (others.length ? ` · could also: ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` +${others.length - 3}` : ''}` : '')
    + (it.local.need > 1 ? ` · needs ${it.local.need} approvals` : '');
}

const WHY_NOT = {
  'no-person': 'Choose your name at the top right to decide.',
  self: 'You cannot decide on a request that concerns yourself.',
  'already-decided': 'You already decided on this request.',
  awaiting: 'Your decision is saved. It counts once your sign-in is confirmed (usually 5–8 minutes).',
  'no-email': 'Your person record has no e-mail address (Settings › People), so you cannot decide.',
  'no-role': 'None of your roles may decide this request.',
  'flow-mode': 'This workflow is decided in Teams or Outlook.',
  'sent-to-flow': 'The approvers answer in Teams or Outlook.'
};

// The action row of a request. `where`: 'home' (queue card, adds the Details link) or 'drawer'.
function reqActions(it, where) {
  const key = esc(it.key), person = me();
  const details = where === 'home' ? `<button class="btn link" data-action="open" data-key="${key}">Details</button>` : '';
  const row = inner => `<div class="acts">${inner}${details}</div>`;
  const p = ui.pending && ui.pending.key === it.key ? ui.pending : null;
  if (p) return `<div class="acts done"><span><b>${p.decision === 'approved' ? 'Approved' : 'Rejected'}</b> <span class="muted">· saving in a moment</span></span><button class="btn sm" data-action="undoDecision">Undo</button><i class="bar" style="animation-delay:-${Math.max(0, Date.now() - p.at)}ms"></i></div>`;
  if (it.status !== 'pending') return where === 'home' ? row('') : '';
  // each request follows the approval mode it pinned (the definition version of its import), not today's setting
  if (itemFlow(it) && !['approved', 'rejected'].includes(it.local.state) && !(it.flow && (it.flow.requested || it.flow.completed))) {
    const emails = approverEmailsFor(cfg, it);
    return emails.length
      ? row(`<button class="btn primary" data-action="sendApproval" data-key="${key}">Send to approvers</button><span class="why">Power Automate starts an approval for ${esc(emails.join(', '))}. ${requiredOf(cfg, it.workflowId || 'access-approvals', 'decide', it.defVersion) > 1 ? 'Everyone must approve.' : 'The first response decides.'}</span>`)
      : row('<span class="why">Nobody with a matching role has an e-mail address. Add e-mails in Settings › People.</span>');
  }
  const chk = decideCheck(it, person);
  if (!chk.ok) { const why = WHY_NOT[chk.reason] || ''; return why || where === 'home' ? row(`<span class="why">${esc(why)}</span>`) : ''; }
  if (ui.rejecting === it.key + '@' + where) return `<div class="acts rejecting"><label for="rej-${where}">Why do you reject this request?</label><textarea id="rej-${where}" placeholder="The requester reads this reason"></textarea><div class="acts-row"><button class="btn primary" data-action="decide" data-decision="rejected" data-key="${key}">Reject request</button><button class="btn" data-action="rejectCancel">Cancel</button></div></div>`;
  return row(`<button class="btn primary" data-action="decide" data-decision="approved" data-key="${key}">Approve</button><button class="btn" data-action="rejectStart" data-key="${key}" data-where="${where}">Reject</button>${where === 'home' ? `<span class="why">${esc(whyMe(it, person))}</span>` : ''}`);
}

function reqCard(it) {
  const ctx = reqContext(it);
  return `<article class="req ${isOld(it) ? 'old' : ''}" data-key="${esc(it.key)}">
    <div class="req-head"><h3>${esc(reqTitle(it))}</h3><span class="${isOld(it) ? 'pill p-amber' : 'muted small'}">${esc(ageText(it))}</span></div>
    <p class="meta">${esc(reqMeta(it))}</p>
    ${ctx.length ? `<ul class="ctx">${ctx.slice(0, 3).map(c => `<li>${c}</li>`).join('')}</ul>` : ''}
    ${reqActions(it, 'home')}
  </article>`;
}

/* ---------- queues ---------- */
const openRequests = () => view.requests.filter(r => r.status === 'pending');
// what this person may decide now, plus (requests decided in Teams/Outlook) what nobody has sent to the approvers yet
const homeQueue = person => openRequests().filter(r => notSent(r) || (!!person && mayDecide(r, person))).sort(byAge);
// decided by this person, still open in the source tool: the follow-up stays until an import shows it closed
function followUps(person) {
  if (!person) return [];
  return openRequests().map(it => {
    const counted = it.local.list.filter(d => d.byId === person.id).pop();
    const waiting = (it.uncounted || []).filter(d => d.byId === person.id).pop();
    const d = counted || waiting;
    if (!d || (ui.pending && ui.pending.key === it.key)) return null;
    const verb = d.decision === 'approved' ? 'Approved' : 'Rejected';
    const next = counted ? (it.local.state === 'partial' ? `${it.local.counted} of ${it.local.need} approvals · waiting for another approver` : `Next: ${d.decision === 'approved' ? 'complete' : 'close'} it in ${it.sourceName}`)
      : waiting.status === 'pending' ? 'Confirming your sign-in · usually 5–8 minutes'
      : `Did not count: ${reasonText(waiting.reason)}`;
    return { it, verb, next, bad: !counted && waiting.status !== 'pending' };
  }).filter(Boolean);
}
// Who looks after the whole team's work: admins and Importers. Demo mode has no sign-in, so the persona's built-in
// roles decide.
const coordinator = () => { const p = me(), holds = r => !!(p && (p.roles || []).includes(r)); return holds(IMPORTER_ROLE) || (demoMode() ? holds(ADMIN_ROLE) : !!store && canConfigure()); };

function teamRows(mine) {
  const rows = [], s = cfg.settings, skip = new Set(mine.map(i => i.key));
  openRequests().filter(r => isOld(r) && !skip.has(r.key) && ['none', 'partial', 'sent'].includes(r.local.state)).sort(byAge).slice(0, 5)
    .forEach(r => rows.push({ a: 'open', key: r.key, text: reqTitle(r), next: `${ageText(r)} · ${r.local.state === 'sent' ? 'with the approvers in Teams/Outlook' : 'waits for ' + (r.roles.map(x => x.name).join(', ') || 'nobody: no role matches')}` }));
  const exp = view.access.filter(a => a.bucket === 'expired').length;
  if (exp) rows.push({ a: 'goto', tab: 'access', preset: 'b:expired', text: `${plural(exp, 'access entry', 'access entries')} expired`, next: 'People who still hold access past its end date' });
  shrunkImports().forEach(x => rows.push({ a: 'tab', tab: 'import', text: `${x.name} lost ${x.removed} of ${plural(x.before, 'account')}`, next: 'Compared with the import before · check that the export was complete' }));
  view.sources.filter(x => x.stale).forEach(x => rows.push({ a: 'tab', tab: 'import', text: `${x.src.name} needs a fresh export`, next: x.latest ? `Last import ${ago(x.latest.importedAt)} · stale after ${plural(Number(x.src.staleAfterDays || s.staleAfterDays), 'day')}` : 'Never imported' }));
  return rows;
}
const rowButton = r => `<li><button data-action="${r.a}" ${r.key ? `data-key="${esc(r.key)}"` : ''} ${r.tab ? `data-tab="${r.tab}"` : ''} data-preset="${esc(r.preset || '')}"><span>${esc(r.text)}</span><span class="next">${esc(r.next)}</span></button></li>`;

/* ---------- rotations on the home screen: what is due, who answers for it, when it was last reminded ---------- */
const DUE_SHOWN = 5, SHRUNK_SHARE = 0.2, SHRUNK_MIN = 3;
const DUE_BUCKETS = ['overdue', 'week', 'month'];
const dueLabel = b => b === 'overdue' ? 'Overdue' : `Due within ${plural(Number(cfg.settings[b === 'week' ? 'warnDays' : 'dueSoonDays']), 'day')}`;
// Admins and Importers look after every account; everybody else sees the accounts assigned to them.
function homeRotations(person) {
  const team = coordinator();
  const due = view.rotations.filter(r => DUE_BUCKETS.includes(r.bucket) && (team || (!!person && !!r.assigned && r.assigned.id === person.id)))
    .sort((a, b) => a.daysLeft - b.daysLeft || String(a.accountName).localeCompare(String(b.accountName)));
  return { team, due };
}
// A rotation export that lost a large share of its accounts against the import before: exports are capped at a row
// limit, so an unscoped download comes in incomplete. Accounts do not leave the vault when their password is rotated.
function shrunkImports() {
  return view.sources.filter(x => x.src.kind === 'rotation' && x.prev && view.diffs[x.src.id]).map(x => ({ name: x.src.name, removed: view.diffs[x.src.id].removed, before: recordList(x.prev).length }))
    .filter(x => x.removed >= SHRUNK_MIN && x.removed >= x.before * SHRUNK_SHARE);
}
// the account's owner: the person behind the personnel number in the vault object name, else the export's owner column
const ownerName = it => { const p = directoryOf(view).get(ownerGpnOf(it.sourceRef)); return (p && p.name) || String(it.owner || '').trim(); };
function dueRow(it) {
  const r = resolveRecipients(cfg, view, it), names = r.to.map(p => p.name || p.email), owner = ownerName(it), last = lastRemindedOf(it);
  const who = names.length ? names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '') : 'Team mailbox';
  const how = names.length ? { hand: 'set by hand', list: 'from the recipient list', rule: r.rule === 'owner' ? 'owner' : 'last modifier' }[r.via] : 'no person found';
  const more = [how, owner && !names.includes(owner) ? `owner ${owner}` : '', r.cc.length ? `copy to ${r.cc.map(p => p.name || p.email).join(', ')}` : ''].filter(Boolean).join(' · ');
  return `<li><button data-action="open" data-key="${esc(it.key)}">
    <span data-col="due">${bucketPill(it.bucket, it.daysLeft)}</span>
    <span data-col="account"><b>${esc(it.accountName)}</b><span class="next">${esc([it.platform, it.safe].filter(Boolean).join(' · ') || '—')}</span></span>
    <span data-col="people">${esc(who)}<span class="next">${esc(more)}</span></span>
    <span data-col="reminded">${last ? 'Reminded ' + fmtDate(last) : 'Not reminded yet'}</span>
  </button></li>`;
}
function dueCard(rot) {
  if (!rot.due.length) return '';
  const groups = DUE_BUCKETS.map(b => [b, rot.due.filter(r => r.bucket === b)]).filter(([, l]) => l.length);
  const mode = cfg.settings.reminderRecipients === 'person' ? 'Reminders go to the people shown' : 'Reminders go to the team mailbox';
  return `<section class="card due" aria-label="Passwords to rotate"><h2>Passwords to rotate <small>${rot.team ? esc(mode) : 'assigned to you'}</small></h2>
    ${groups.map(([b, l]) => `<h3 data-bucket="${b}">${esc(dueLabel(b))} <span class="muted">· ${l.length}</span></h3>
      <ul class="rows">${l.slice(0, DUE_SHOWN).map(dueRow).join('')}</ul>
      ${l.length > DUE_SHOWN ? `<p><button class="btn link" data-action="goto" data-tab="rotations" data-preset="b:${b}">Show all ${l.length} in Rotations</button></p>` : ''}`).join('')}
  </section>`;
}

function vHome() {
  if (!view.sources.length) return `<div class="card"><h2>Welcome</h2><p>No data yet. Start in <button class="btn link" data-action="tab" data-tab="import">Import</button>: drop the export of a source tool. Then add your team and roles in <button class="btn link" data-action="tab" data-tab="settings">Settings</button>.</p></div>`;
  const w = whoState(), person = me(), queue = homeQueue(person), open = openRequests().length;
  const toSend = queue.filter(notSent).length, n = queue.length;
  const rot = homeRotations(person), hasRequests = view.sources.some(x => x.src.kind === 'request');
  let title, lead = '';
  if (n && toSend === n) title = `${plural(n, 'request')} ${n === 1 ? 'is' : 'are'} not with the approvers yet`;
  else if (n) title = `${plural(n, 'request')} ${n === 1 ? 'waits' : 'wait'} for ${toSend ? 'you' : 'your decision'}`;
  else if (rot.due.length) title = `${plural(rot.due.length, 'password')} ${rot.due.length === 1 ? 'is' : 'are'} due for rotation`;
  else if (rot.team && view.rotations.length && !hasRequests) title = `No password is due within ${plural(Number(cfg.settings.dueSoonDays), 'day')}`;
  else if (flowMode()) title = 'Every open request is with the approvers';
  else if (person) title = 'Nothing waits for your decision';
  else if (w.kind === 'unlisted') { title = 'You are not on the team list yet'; lead = `Your sign-in ${esc(w.email)} is confirmed, but no person carries this address. ${canConfigure() ? 'Add yourself in <button class="btn link" data-action="tab" data-tab="settings">Settings</button>.' : 'Ask an admin to add you in Settings › People.'}`; }
  else { title = 'Who are you?'; lead = w.kind === 'pending' ? 'Choose your name at the top right. The tool is confirming your sign-in in the background; on a new computer this takes a few minutes, once.' : 'Choose a person at the top right.'; }
  if (!queue.length && !lead && open) lead = `<button class="btn link" data-action="tab" data-tab="requests">See all ${plural(open, 'open request')}</button>`;
  const shown = queue.slice(0, 12);
  const fu = followUps(person), team = coordinator() ? teamRows(queue) : null;
  const side = (fu.length ? `<div class="card"><h2>Decided by you <small>until the source tool shows it</small></h2><ul class="rows">${fu.map(f => rowButton({ a: 'open', key: f.it.key, text: `${f.verb} · ${reqTitle(f.it)}`, next: f.next })).join('')}</ul></div>` : '')
    + (team ? `<div class="card"><h2>Team <small>needs attention</small></h2>${team.length ? `<ul class="rows">${team.map(rowButton).join('')}</ul>` : '<p class="muted small">Nothing needs attention.</p>'}</div>` : '');
  // held rotation reminders concern the people who import: shown above everything else, to them only
  return `${coordinator() ? holdBanner() : ''}<div class="home ${side ? '' : 'solo'}">
    <section class="queue" aria-label="Waiting for you">
      <h1 class="page-title">${esc(title)}</h1>${lead ? `<p class="subtitle">${lead}</p>` : ''}
      ${shown.map(reqCard).join('')}
      ${queue.length > shown.length ? `<p><button class="btn link" data-action="tab" data-tab="requests">Show all ${queue.length} in Requests</button></p>` : ''}
      ${dueCard(rot)}
    </section>
    ${side ? `<aside class="side" aria-label="Follow-ups">${side}</aside>` : ''}
  </div>`;
}

/* ---------- a decision is written after a short moment in which it can be taken back ---------- */
// Events are write-once, so "undo" has to happen before the write. Anything that leaves the item (another decision,
// another page, closing the tab) writes at once.
async function flushPending() {
  const p = ui.pending;
  if (!p) return;
  clearTimeout(p.timer); ui.pending = null;
  const r = await run({ type: 'decide', itemKey: p.key, stage: 'decide', decision: p.decision, comment: p.comment });
  if (r.error) { refresh(); return; }
  const ok = p.decision === 'approved';
  toast(stampMode() ? `${ok ? 'Approval' : 'Rejection'} saved — ${STAMP_NOTE}; then complete it in the source tool`
    : ok ? 'Approval recorded — complete it in the source tool too' : 'Rejection recorded — close it in the source tool too');
}
function startDecision(key, decision, comment) {
  ui.rejecting = null;
  ui.pending = { key, decision, comment: comment || '', at: Date.now(), timer: setTimeout(() => flushPending().catch(e => { console.error(e); toast('Error: ' + (e && e.message || e)); }), UNDO_MS) };
  refresh();
}
window.addEventListener('pagehide', () => { flushPending(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPending(); });

/* ---------- search (Ctrl K): jump to a request, an account, a person or a page ---------- */
const pal = { items: [], sel: 0 };
function palResults(q) {
  const out = [], add = (label, hint, go) => out.push({ label, hint, go });
  const pages = [...TABS, ...TABS_MORE].filter(([, l]) => textMatch(q, l));
  if (!q) { homeQueue(me()).slice(0, 5).forEach(r => add(reqTitle(r), 'waits for you', { open: r.key })); pages.forEach(([id, l]) => add(l, 'page', { tab: id })); return out; }
  view.requests.filter(r => textMatch(q, r.requestId, r.accountName, r.requestedFor, r.requestedBy, r.requestType)).sort(byAge).slice(0, 5)
    .forEach(r => add(`${reqTitle(r)} · ${r.accountName}`, [r.requestId, reqStatus(r)[1]].filter(Boolean).join(' · '), { open: r.key }));
  accountsList().filter(a => textMatch(q, a.accountName, a.spokesperson)).slice(0, 4).forEach(a => add(`${a.accountName} · ${a.platform}`, 'account', { open: a.key }));
  [...new Set(view.access.filter(a => textMatch(q, a.person)).map(a => a.person))].slice(0, 3).forEach(n => add(n, 'access of this person', { tab: 'access', q: n }));
  pages.forEach(([id, l]) => add(l, 'page', { tab: id }));
  return out.slice(0, 10);
}
function renderPalette() {
  pal.items = palResults($('#pal-q').value.trim());
  pal.sel = Math.min(pal.sel, Math.max(0, pal.items.length - 1));
  $('#pal-list').innerHTML = pal.items.length ? pal.items.map((x, i) => `<li role="option" class="${i === pal.sel ? 'sel' : ''}" aria-selected="${i === pal.sel}" data-action="palGo" data-i="${i}"><span>${esc(x.label)}</span><small>${esc(x.hint)}</small></li>`).join('') : '<li class="none">Nothing found.</li>';
}
function openPalette() { if (!store) return; const p = $('#palette'); p.classList.add('open'); $('#pal-q').value = ''; pal.sel = 0; renderPalette(); $('#pal-q').focus(); }
function closePalette() { $('#palette').classList.remove('open'); }
async function palGo(i) {
  const x = pal.items[i]; if (!x) return;
  closePalette();
  if (x.go.tab) { await flushPending(); ui.tab = x.go.tab; if (x.go.q) ui.f[ui.tab] = { q: x.go.q }; closeDrawer(); refresh(); window.scrollTo(0, 0); }
  else renderDrawer(x.go.open);
}

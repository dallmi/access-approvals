/* =========================================================================
   Rendering
   ========================================================================= */
const BUCKET = {
  overdue: ['Overdue', 'p-red'], expired: ['Expired', 'p-red'], week: ['≤ 7 days', 'p-amber'], month: ['≤ 30 days', 'p-blue'],
  ok: ['OK', 'p-green'], unknown: ['No date', 'p-grey'], none: ['No expiry', 'p-grey']
};
const bucketPill = (b, days) => {
  const [l, cls] = BUCKET[b] || [b, 'p-grey'];
  const txt = days == null ? l : days < 0 ? (b === 'expired' ? `expired ${-days} d ago` : `${-days} d overdue`) : days === 0 ? 'today' : `in ${days} d`;
  return `<span class="pill ${cls}" title="${esc(l)}">${esc(txt)}</span>`;
};
const statusPill = s => `<span class="pill ${{ pending: 'p-amber', approved: 'p-green', rejected: 'p-red', done: 'p-grey', other: 'p-grey' }[s] || 'p-grey'}">${esc(STATUS_LABEL[s] || s)}</span>`;
const flowMode = () => approvalModeOf(cfg, 'access-approvals') === 'flow';
// the approval mode the item pinned (the definition version of its import), not today's setting
const itemFlow = it => approvalModeOf(cfg, it.workflowId || 'access-approvals', it.defVersion) === 'flow';
const notSent = it => itemFlow(it) && it.local.state === 'none';

/* ---------- verified status (spec 5.6): badges from State.identity / validity / importTrust ---------- */
const REASON_TEXT = {
  'not-admin': 'not made by an admin', 'no-bootstrap': 'no admin is set up yet', 'bootstrap-admin': 'a first admin is managed in stamps/_bootstrap.json',
  'last-admin': 'would leave no admin', 'built-in': 'the admin role is built-in', 'bad-definition': 'invalid workflow definition',
  'no-role': 'no role that may decide this', self: 'own request', 'already-decided': 'already decided', 'own-import': 'the decider imported this request',
  'untrusted-item': 'the import is not confirmed', 'unknown-item': 'request not in the imported data', 'item-closed': 'request already closed',
  'flow-mode': 'this workflow is decided via Power Automate', 'sent-to-flow': 'already sent to approvers', conflict: 'file copied or id used twice',
  'unknown-person': 'the sign-in matches no person', 'unknown-decision': 'unknown decision', 'not-flow-account': 'not written by a flow account',
  'no-email': 'no e-mail address', 'bad-id': 'unexpected file id', 'bad-stamp': 'the sign-in record is damaged'
};
const reasonText = r => REASON_TEXT[r] || r || 'not allowed';
const pills = bs => bs.map(([cls, t]) => `<span class="pill ${cls}">${esc(t)}</span>`).join(' ');
const badgeText = bs => bs.map(b => b[1]).join(' · ');
const demoMode = () => !store || store.identity === 'demo';
// folder mode: nothing counts before its stamp, so messages about saving say so
const STAMP_NOTE = 'it counts once your sign-in is confirmed (usually 5–8 minutes)';
const stampMode = () => !!store && store.identity === 'stamp';
const savedMsg = what => (stampMode() ? `${what} — ${STAMP_NOTE}` : what);
// [[class, text]] for one event: how its sign-in and its rules came out. Demo: only what does not count.
// `file`: the file name the row shows; a file reusing a stamped id under another name is a copy (R13): no effect.
function eventBadges(eventId, file) {
  if (file && (cfg.copies || []).some(x => x.kind === 'event' && x.id === String(eventId) && x.file === file)) return [['p-red', 'Invalid: ' + reasonText('conflict')]];
  const id = cfg.identity[eventId], v = cfg.validity[eventId];
  if (!id) return [];
  const status = v ? v.status : id.status === 'verified' || id.status === 'demo' ? 'valid' : id.status === 'conflict' ? 'invalid' : id.status;
  const reason = v ? v.reason : id.status === 'conflict' ? 'conflict' : null;
  const out = [];
  if (status === 'pending') out.push(['p-amber', 'Awaiting confirmation']);
  else if (status === 'tampered') out.push(['p-red', 'Changed after creation']);
  else if (status === 'invalid') out.push(['p-red', 'Invalid: ' + reasonText(reason)]);
  else if (!demoMode() && id.email) out.push(['p-green', 'Confirmed · ' + id.email]);
  // the stamp keeps the original content: a later change to the file is shown, the original still counts (R13)
  if (id.changed) out.push(['p-bronze', 'File changed after creation · original counts']);
  if (id.labelMismatch) out.push(['p-bronze', 'Name ≠ sign-in']);
  return out;
}
// the same for an import (State.importTrust). `short`: the import history column says only "Not trusted";
// Activity and the drawer give the cause.
function importBadges(importId, file, short) {
  const bad = (text, reason) => ['p-red', short ? 'Not trusted' : text || 'Invalid: ' + reasonText(reason)];
  if (file && (cfg.copies || []).some(x => x.kind === 'import' && x.id === String(importId) && x.file === file)) return [bad(null, 'conflict')];
  const t = cfg.importTrust[importId];
  if (!t || t.status === 'demo') return [];
  // R14: an import whose signer holds no `importer` is ignored: shown in the history, never used
  if (t.status === 'invalid' && t.reason === 'not-importer') return [['p-grey', 'Not from an Importer · ignored']];
  return [{ verified: ['p-green', 'Confirmed · ' + t.email], pending: ['p-amber', 'Awaiting confirmation'], tampered: bad('Changed after creation'),
    conflict: bad(null, 'conflict'), 'bad-id': bad(null, 'bad-id'), invalid: bad(null, t.reason) }[t.status] || ['p-grey', t.status],
    ...(t.changed ? [['p-bronze', 'File changed after creation · original counts']] : [])];
}
// who counts for a decision: the signed-in person when the sign-in names someone else than the label (never the label)
function decider(e) {
  const id = cfg.identity[e.id] || {}, p = id.personId && cfg.people[id.personId];
  return id.labelMismatch && p ? p.name : e.by;
}
// R14: outside the demo only people holding `importer` may import (execute refuses the rest; replay ignores their files)
const canImport = () => demoMode() || !!(me() && (me().roles || []).includes('importer'));
const tags = arr => arr.map(x => `<span class="tag">${esc(x)}</span>`).join('');

function refresh() {
  // a re-render (e.g. after a sync) must not eat a half-written note or reason
  const typed = [...document.querySelectorAll('#view textarea[id], #drawer textarea[id]')].map(t => [t.id, t.value]);
  derive();
  renderHeader(); renderNav(); renderView();
  if (ui.drawer) renderDrawer(ui.drawer);
  typed.forEach(([id, v]) => { const t = document.getElementById(id); if (t && v) t.value = v; });
}
function renderHeader() {
  const h = $('#hdr');
  if (!store) { h.innerHTML = ''; return; }
  const people = Object.values(cfg.people).sort((a, b) => a.name.localeCompare(b.name));
  const w = whoState(), cur = me(), wait = signInWaitMin();
  const pick = label => `<label class="muted">${label}
      <select data-change="me" ${people.length ? '' : 'disabled'}>
        <option value="">${people.length ? '— choose —' : 'add people in Settings'}</option>
        ${people.map(p => `<option value="${esc(p.id)}" ${cur && cur.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label>`;
  // one place says who you are: a persona in the demo, the confirmed sign-in otherwise ("You are" only until then)
  const who = w.kind === 'demo' ? pick('View as')
    : w.kind === 'verified' ? `<span class="who" id="who" title="${esc(w.email)}"><b>${esc(w.person.name)}</b> <span class="muted">· sign-in confirmed</span></span>`
    : w.kind === 'unlisted' ? `<span class="who" id="who"><b>${esc(w.email)}</b> <span class="muted">· not on the team list</span></span>`
    : `${pick('You are')}<span class="muted small" id="who">${wait != null && wait > 20 ? `sign-in not confirmed after ${wait} min — is the identity flow running?` : 'confirming your sign-in…'}</span>`;
  h.innerHTML = `
    <button class="search" data-action="palette" aria-label="Search">Search <kbd>${/Mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>
    <span class="mode ${store.mode}">${store.mode === 'demo' ? 'Demo · nothing is saved' : (store.mode === 'lists' ? 'SharePoint lists: ' : 'Team folder: ') + esc(store.label)}</span>
    ${store.shared ? `<span class="muted small" id="syncInfo">synced ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>` : ''}
    ${who}
    <button class="btn sm" data-action="leave">${store.mode === 'demo' ? 'Leave demo' : store.mode === 'lists' ? 'Disconnect' : 'Switch folder'}</button>`;
}
// Few entries for everybody: the overview, approvals when requests are imported, the audit report, set-up for those
// who look after the tool. Every other page stays one click further away, behind More.
const hasKind = k => view.sources.some(x => x.src.kind === k);
const navTabs = () => [['home', view.rotations.length ? 'Overview' : 'Waiting for you'],
  ...(view.rotations.length && hasKind('request') ? [['approvals', 'Approvals']] : []),
  ...(view.rotations.length ? [['report', 'Audit report']] : []),
  ...(coordinator() ? [['setup', 'Set-up']] : [])];
const navMore = () => [...(hasKind('request') ? [['requests', 'Requests']] : []), ['rotations', 'Rotation table'], ...(hasKind('access') ? [['access', 'Access']] : []), ['accounts', 'Accounts'],
  ...(hasKind('request') ? [['performance', 'Performance']] : []), ['import', 'Import'], ['activity', 'Activity'], ['settings', 'Settings']];
function renderNav() {
  const n = $('#nav');
  if (!store) { n.innerHTML = ''; return; }
  const v = view, queue = v.sources.length ? homeQueue(me()) : [];
  const counts = {
    home: [v.rotations.length ? v.rotations.filter(r => r.bucket === 'overdue').length : queue.length, true],
    approvals: [queue.length, true],
    requests: [openRequests().length, false],
    rotations: [v.rotations.filter(r => r.bucket === 'overdue' || r.bucket === 'week').length, true],
    access: [v.access.filter(a => a.bucket === 'expired' || a.bucket === 'week').length, true],
    import: [v.sources.filter(x => x.stale).length, true]
  };
  const btn = sec => ([id, label]) => {
    const c = counts[id];
    return `<button class="${ui.tab === id ? 'active' : ''}${sec ? ' sec' : ''}" data-action="tab" data-tab="${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>${label}${c && c[0] ? `<span class="count ${c[1] ? 'hot' : ''}">${c[0]}</span>` : ''}</button>`;
  };
  const more = navMore(), inMore = more.some(([id]) => id === ui.tab);
  n.innerHTML = navTabs().map(btn(false)).join('') + `<span class="spacer"></span><div class="navmore"><button class="sec ${inMore ? 'active' : ''}" data-action="moreNav" aria-haspopup="true" aria-expanded="${!!ui.navMore}">${inMore ? esc(more.find(([id]) => id === ui.tab)[1]) : 'More'} ▾</button>${ui.navMore ? `<div class="navmenu" id="navmenu">${more.map(btn(true)).join('')}</div>` : ''}</div>`;
}
function renderView() {
  const el = $('#view');
  const act = document.activeElement, actId = act && act.id, pos = act && act.selectionStart;
  if (!store) { el.innerHTML = landingHTML(); return; }
  renderFbar();
  const fn = { home: () => (view.rotations.length ? vOverview() : vHome()), approvals: vHome, report: vReport, setup: vSetup, performance: vPerformance, rotations: vRotations, requests: vRequests, access: vAccess, accounts: vAccounts, import: vImport, activity: vActivity, settings: vSettings }[ui.tab];
  el.innerHTML = (store.identity === 'stamp' && cfg.admin.via === 'no-bootstrap' ? '<div class="banner warn">No admin is set up yet. The site owner must create stamps/_bootstrap.json — see the identity flow guide (power-automate/identity-stamp-flow.md). Until then no configuration change counts.</div>' : '')
    + (fn || vHome)();
  markOpenRow();
  if (actId) { const n = document.getElementById(actId); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } }
}

/* ---------- landing ---------- */
function landingHTML() {
  const fs = typeof window.showDirectoryPicker === 'function', sp = !!spSiteGuess();
  return `<div class="landing">
    <div><div class="page-title">Access Approvals</div><p class="subtitle">Open approvals, credential rotations and expiring access for spokesperson accounts. The tool stores no passwords.</p></div>
    <div class="card"><h2>Team folder <small>shared with your team</small></h2>
      <div class="opt"><p class="small">The SharePoint folder that OneDrive syncs to this computer. Everyone who syncs it sees the same data. ${fs ? '' : '<br><b>Not available in this browser. Use Edge or Chrome.</b>'}</p>
      <div class="opt-acts">
        <button class="btn primary" data-action="reconnect" id="btnReconnect" style="display:none">Open</button>
        <button class="btn primary" data-action="connect" id="btnConnect" ${fs ? '' : 'disabled'}>Connect folder…</button></div></div></div>
    <div class="card"><h2>Demo <small>invented data, nothing is saved</small></h2>
      <div class="opt"><p class="small">See how the tool works with example accounts, requests and roles.</p><div class="opt-acts"><button class="btn" data-action="demo">Open demo</button></div></div></div>
    <div class="card"><h2>SharePoint lists <small>only when this page is opened from SharePoint</small></h2>
      <div class="opt"><p class="small">Stores everything in three lists on a SharePoint site (<code>AA_Events</code>, <code>AA_Imports</code>, <code>AA_State</code>). Works only if SharePoint itself serves this page — the diagnostic (Section 2) tells you. ${sp ? '' : '<br><b>This page is opened from your disk, so the browser will block the connection.</b>'}</p>
      <div class="opt-acts">
        <button class="btn" data-action="spReconnect" id="btnSpReconnect" style="display:none">Reconnect</button>
        <button class="btn" data-action="spConnect">Connect to lists…</button></div></div></div>
  </div>`;
}

/* ---------- toolbar helpers ---------- */
const fval = (tab, k) => (ui.f[tab] || {})[k] || '';
function searchBox(tab, ph) { return `<input type="search" id="q-${tab}" data-filter="${tab}:q" placeholder="${esc(ph || 'Search…')}" value="${esc(fval(tab, 'q'))}" style="min-width:220px">`; }
function selectFilter(tab, key, label, options) {
  return `<select id="f-${tab}-${key}" data-filter="${tab}:${key}"><option value="">${esc(label)}: all</option>${options.map(([v, l]) => `<option value="${esc(v)}" ${fval(tab, key) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
const platforms = items => [...new Set(items.map(i => i.platform).filter(Boolean))].sort().map(p => [p, p]);
const textMatch = (q, ...vals) => !q || vals.some(v => norm(v).includes(norm(q)));
function sortItems(tab, items, cols) {
  const s = ui.sort[tab]; if (!s) return items;
  const col = cols.find(c => c.k === s.k); if (!col) return items;
  const val = col.sv || (i => i[col.k]);
  return [...items].sort((a, b) => {
    let x = val(a), y = val(b);
    if (x == null || x === '') return 1; if (y == null || y === '') return -1;
    const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return s.d * r;
  });
}
function tableHTML(tab, cols, items, empty) {
  if (!items.length) return `<div class="empty">${empty || 'Nothing to show.'}</div>`;
  const s = ui.sort[tab];
  return `<div class="scroll"><table><thead><tr>${cols.map(c => `<th ${c.nosort ? '' : `data-sort="${tab}:${c.k}"`} ${c.title && c.title() ? `title="${esc(c.title())}"` : ''} class="${c.num ? 'num' : ''}">${esc(c.l)}${s && s.k === c.k ? `<span class="arr">${s.d > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('')}</tr></thead>
    <tbody>${items.map(i => `<tr class="click" data-action="open" data-key="${esc(i.key)}">${cols.map(c => `<td class="${c.num ? 'num' : ''}" data-col="${c.k}">${c.r ? c.r(i) : esc(i[c.k] == null || i[c.k] === '' ? '—' : i[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const assignedCell = i => i.assigned ? esc(i.assigned.name) : '<span class="muted">—</span>';
const notesCell = i => i.notes.length ? `<span class="tag">${i.notes.length} note${i.notes.length > 1 ? 's' : ''}</span>` : '';

/* ---------- rotation reminders on hold: shown on the home screen (team) ---------- */
// Reminders hold when the rotation exports are too old (core/reminders.js freshUntil); say so and name the sources
function holdBanner() {
  const rr = rotationReminders(cfg, view, new Date()), today = isoDate(new Date());
  const testBanner = rr.test ? `<div class="banner warn">Reminders go to ${esc(rr.testRecipient)} only (test)</div>` : '';
  if (!view.rotations.length) return testBanner;
  if (rr.freshUntil && rr.freshUntil >= today) return testBanner;
  const names = rr.feedingSources.filter(x => !x.freshUntil || x.freshUntil < today).map(x => x.name).filter(Boolean);
  return testBanner + `<div class="banner warn">Rotation reminders are on hold: import a fresh export${names.length ? ` (${esc(names.join(', '))})` : ''}</div>`;
}
/* ---------- performance: how approvals perform (spec 5.11) ---------- */
function vPerformance() {
  if (!view.sources.length) return '<div class="card"><h2>Performance</h2><div class="empty">No data yet.</div></div>';
  return vMetricsCard(metricsNow());
}
const pctOf = x => x == null ? '—' : Math.round(x * 100) + ' %';
function vMetricsCard(m) {
  const d = m.decided, t = m.daysToDecision, o = m.openByAge, open = o['0-2'] + o['3-7'] + o['8-14'] + o['15+'];
  const kp = (l, v, sub) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  const kpis = [
    kp('Decided', d.total, `${d.approved} approved · ${d.rejected} rejected`),
    kp('Median days to decision', t.median == null ? '—' : t.median, t.baseline != null ? `e-mail process: ${esc(t.baseline)} days` : 'set a baseline in Settings'),
    kp('Decided via Power Automate', d.total ? pctOf(d.viaFlow / d.total) : '—', `${d.viaFlow} of ${d.total}`),
    kp('Open (not decided here)', open, `15+ days: ${o['15+']}`)
  ].join('');
  const rows = m.months.map(x => `<tr><td>${esc(x.month)}</td><td class="num">${x.decided}</td><td class="num">${x.medianDaysToDecision == null ? '—' : x.medianDaysToDecision}</td></tr>`).join('');
  return `<div class="card"><h2>How approvals perform <small>last ${m.period.days} days</small></h2>
    <div class="kpis">${kpis}</div>
    <h3 style="margin-top:1rem">By month</h3>
    <table><thead><tr><th>Month</th><th class="num">Decided</th><th class="num">Median days</th></tr></thead><tbody>${rows}</tbody></table>
    <p style="margin-top:.75rem"><b>Open by age</b> <span class="muted">0–2 d: ${o['0-2']} · 3–7 d: ${o['3-7']} · 8–14 d: ${o['8-14']} · 15+ d: ${o['15+']}</span></p>
    <p><b>Rotations on time</b> <span class="muted">${pctOf(m.rotations.onTimeShare)}</span></p></div>`;
}

/* ---------- reminder recipients: initials, column, account-panel picker ---------- */
const initialsOf = n => { const w = String(n || '').trim().split(/[\s.@_-]+/).filter(Boolean); return ((w[0] || '?')[0] + (w.length > 1 ? w[1][0] : '')).toUpperCase(); };
const personLabel = p => (p.name && p.name !== p.email ? p.name + ' <' + p.email + '>' : p.email);
const avatar = p => `<span class="av" title="${esc(personLabel(p))}">${esc(initialsOf(p.name || p.email))}</span>`;
// "Reminder to" cell of the Rotations list: up to three initials circles, +N, ✎ when set by hand, dashed TM when nobody is found.
const recipientsCell = i => {
  const r = resolveRecipients(cfg, view, i), hand = r.via === 'hand' ? ' <span class="src hand" title="Set by hand">✎</span>' : '';
  if (!r.to.length) return `<span class="av box" title="Team mailbox (no person found)">TM</span>${hand}`;
  return `<span class="av-stack">${r.to.slice(0, 3).map(avatar).join('')}</span>${r.to.length > 3 ? ` <span class="muted small" title="${esc(r.to.slice(3).map(personLabel).join(', '))}">+${r.to.length - 3}</span>` : ''}${hand}`;
};
const rcptMeta = e => e.group ? `${e.count} member${e.count === 1 ? '' : 's'}` : e.from === 'directory' && (e.rank || e.division) ? [e.rank, e.division].filter(Boolean).join(' · ') : e.from === 'person' ? 'Tool person' : e.count ? `List: ${e.count} account${e.count > 1 ? 's' : ''}` : '';
// one picker, two homes: the account panel (people and groups, state ui.rcpt) and the group editor (people only, state ui.grp)
const PICKERS = {
  'rcpt-input': { st: () => ui.rcpt, box: '#rcpt-suggest', groups: true, chosen: () => rcptChosen(rcptCurrent()), add: e => rcptAdd(e), last: async () => { const to = rcptCurrent(); if (to.length) await rcptSave(to.slice(0, -1)); } },
  'grp-input': { st: () => ui.grp, box: '#grp-suggest', groups: false, chosen: () => rcptChosen(ui.grp.members), add: async e => grpAdd(e), last: async () => { if (ui.grp.members.length) { ui.grp.members.pop(); grpDraw(); } } }
};
const rcptChosen = es => new Set(es.map(x => (x.group ? 'g:' + x.group : x.email)));
// suggestions for the typed text (people not yet chosen), plus "Use ‹address›" for a full unknown e-mail
function rcptHits(pk) {
  const q = pk.st().q.trim(), all = pickerPeople(cfg, view), chosen = pk.chosen();
  const hits = searchPeople(all.filter(e => (pk.groups || !e.group) && !chosen.has(e.group ? 'g:' + e.group : e.email)), q);
  const mail = normEmail(q);
  if (EMAIL_RE.test(q) && !chosen.has(mail) && !all.some(e => e.email === mail)) hits.push({ email: mail, name: mail, from: 'typed' });
  return hits;
}
function rcptSuggestHTML(pk) {
  const st = pk.st(), q = st.q.trim();
  st.hits = q.length >= 2 ? rcptHits(pk) : [];
  if (q.length < 2) return '';
  st.hl = Math.min(st.hl, Math.max(st.hits.length - 1, 0));
  if (!st.hits.length) return '<div class="suggest"><div class="sg muted">No match in the people lists. Type a full e-mail address.</div></div>';
  const anyGroup = st.hits.some(e => e.group);
  return `<div class="suggest">${st.hits.map((e, n) => (anyGroup && n === 0 ? '<div class="sgh">Groups</div>' : anyGroup && !e.group && st.hits[n - 1].group ? '<div class="sgh">People</div>' : '') + `<div class="sg ${n === st.hl ? 'hl' : ''}" data-action="${pk.act || (pk.groups ? 'rcptPick' : 'grpPick')}" data-i="${n}">`
    + (e.from === 'typed' ? `<span class="av box">@</span><span><div class="n">Use “${esc(e.email)}”</div><div class="e">not in any list yet</div></span>`
      : e.group ? `<span class="av">👥</span><span><div class="n">${esc(e.name)}</div></span><span class="why">${esc(rcptMeta(e))}</span>`
      : `${avatar(e)}<span><div class="n">${esc(e.name)}</div><div class="e">${esc(e.email)}</div></span><span class="why">${esc(rcptMeta(e))}</span>`) + '</div>').join('')}</div>`;
}
// The entries of the account panel: a hand-set list as stored (people and groups, so an edit keeps the groups);
// anything else starts from the resolved people.
// In list or rule mode the groups stay groups ({ group } entries) and the people they do not cover follow,
// so a first edit keeps the link to the group.
const rcptEntries = (c, it, r) => {
  if (r.via === 'hand' && c.recipientOverrides[it.accountKey]) return c.recipientOverrides[it.accountKey].to;
  const covered = new Set(r.groups.flatMap(g => (c.groups[g.id] || { members: [] }).members.map(m => normEmail(m.email))));
  return [...r.groups.map(g => ({ group: g.id })), ...r.to.filter(p => !covered.has(normEmail(p.email)))];
};
// Folder mode: a configuration event counts only once its stamp arrives (minutes), so replay still shows the old
// state. The next edit must start from this person's own newest pending event, or it would overwrite the first.
// Returns that event when it is newer than every applied event of the same kind (`types`, `match` on the payload).
function pendingEdit(types, match) {
  const by = configActor().name, st = e => (cfg.validity[e.id] || {}).status;
  const xs = data.events.filter(e => types.includes(e.type) && match(e.payload || {}) && (st(e) === 'valid' || (st(e) === 'pending' && e.by === by)));
  const last = xs.sort((a, b) => codeOrder(isoTime(a.at), isoTime(b.at))).pop();
  return last && st(last) === 'pending' ? last : null;
}
const AWAITING = '<span class="pill p-amber">Awaiting confirmation</span>';
// The account panel's state: the resolved recipients, the entries an edit starts from, and the own pending edit.
// A pending reset shows (and edits) what the list or the rule would give; a pending set shows its entries.
function rcptState(it) {
  const pending = pendingEdit(['recipients_set', 'recipients_reset'], p => p.accountKey === it.accountKey);
  const c = pending && pending.type === 'recipients_reset' ? { ...cfg, recipientOverrides: Object.fromEntries(Object.entries(cfg.recipientOverrides).filter(([k]) => k !== it.accountKey)) } : cfg;
  const r = resolveRecipients(c, view, it);
  return { r, pending, entries: pending && pending.type === 'recipients_set' ? cleanRecipientEntries(pending.payload.to) : rcptEntries(c, it, r) };
}
const groupChip = (id, x) => { const g = cfg.groups[id];
  return `<span class="chip grp" title="${esc(g ? (g.members.map(m => m.name || m.email).join('\n') || 'no members') : 'This group no longer exists')}">👥 ${esc(g ? g.name : id)}${g ? ` · ${g.members.length}` : ' (missing)'}${x ? `<span class="x" title="Remove" data-action="rcptRemove" data-group="${esc(id)}">×</span>` : ''}</span>`; };
// "Reminder to" section of a rotation's account panel
function rcptSection(it, inPanel) {
  if (!ui.rcpt || ui.rcpt.key !== it.key) ui.rcpt = { key: it.key, q: '', hl: 0, hits: [] };
  const { r, entries, pending } = rcptState(it), admin = canConfigure(), chosen = new Set(r.to.map(x => x.email));
  const chip = (p, x) => p.group ? groupChip(p.group, x) : `<span class="chip">${avatar(p)}${esc(p.name || p.email)}${x ? `<span class="x" title="Remove" data-action="rcptRemove" data-email="${esc(p.email)}">×</span>` : ''}</span>`;
  const row = r.to.find(x => x.email) && view.recipients.find(x => x.role === 'To' && chosen.has(normEmail(x.email)));
  const src = row && (view.sources.find(x => x.src.id === row.sourceId) || {}).src;
  const hand = pending ? pending.type === 'recipients_set' : r.via === 'hand';
  const line = (hand ? `<span class="src hand">✎ set by hand by ${esc((pending ? pending.by : r.setBy) || 'unknown')}, ${fmtTs(pending ? pending.at : r.setAt)}</span>${admin ? ' <button class="btn link" data-action="rcptReset">Back to list</button>' : ''}`
    : r.via === 'list' ? `<span class="src">from list ${esc(src ? src.name : 'Recipient list')}, imported ${fmtDate(row ? row.importedAt : (view.recipients[0] || {}).importedAt)}</span>`
    : r.via === 'rule' ? `<span class="src">via rule: ${r.rule === 'owner' ? 'owner' : 'last modifier'}</span>`
    : '<span class="src">no person found: goes to the team mailbox</span>') + (pending ? ' ' + AWAITING : '');
  const ccs = [cfg.settings.reminderTeamMailbox, ...r.cc.map(x => x.email)].filter(Boolean);
  const last = [...cfg.reminders].reverse().find(x => x.kind !== 'test' && (x.itemKeys || []).includes(it.key));
  return `<h4>Reminder to ${line}</h4>
    <div class="field">${entries.map(p => chip(p, admin)).join('')}${entries.length || !admin ? '' : '<span class="muted small">nobody yet</span>'}
      ${admin ? `<input id="rcpt-input" type="text" value="${esc(ui.rcpt.q)}" placeholder="Add a name, group or e-mail" autocomplete="off"><div id="rcpt-suggest">${rcptSuggestHTML(PICKERS['rcpt-input'])}</div>` : ''}</div>
    <h4>Copy (CC)</h4><div class="field ro">${ccs.length ? ccs.map(m => `<span class="chip cc">${esc(m)}</span>`).join('') : '<span class="muted small">none</span>'}</div>
    ${inPanel ? '' : `<h4>Last reminded</h4><div class="muted small">${last ? `${fmtTs(last.at)} · to ${esc(list(last.to).join(', ') || '—')}${list(last.cc).length ? ' · cc ' + esc(list(last.cc).join(', ')) : ''}` : 'not yet'}</div>`}`;
}
async function rcptSave(to) {
  const it = view.byKey.get(ui.drawer); if (!it) return;
  ui.rcpt.q = ''; ui.rcpt.hl = 0;
  const r = await run({ type: 'recipients_set', accountKey: it.accountKey, to, label: it.accountName });
  if (!r.error) { toast('Recipients saved'); const el = $('#rcpt-input'); if (el) el.focus(); }
}
const rcptCurrent = () => { const it = view.byKey.get(ui.drawer); return it ? rcptState(it).entries : []; };
const rcptAdd = e => rcptSave([...rcptCurrent(), e.group ? { group: e.group } : { name: e.name, email: e.email }]);

/* ---------- recipient groups (Settings › People): named sets of people, built from the HR directory ---------- */
const groupUse = id => Object.values(cfg.recipientOverrides).filter(o => (o.to || []).some(x => x.group === id)).length;
// A group as this person last saved it: the own pending group_upsert (folder mode, see pendingEdit), else the applied one.
function groupOf(id) {
  const p = pendingEdit(['group_upsert', 'group_remove'], x => x.id === id);
  if (p && p.type === 'group_upsert') return { g: { id, name: String(p.payload.name || '').trim(), description: String(p.payload.description || '').trim(), members: cleanGroupMembers(p.payload.members) }, pending: true };
  return { g: cfg.groups[id] || null, pending: !!p };
}
// applied groups and the own pending new ones
const groupIds = () => [...new Set([...Object.keys(cfg.groups), ...data.events.filter(e => e.type === 'group_upsert' && (cfg.validity[e.id] || {}).status === 'pending' && e.by === configActor().name).map(e => String((e.payload || {}).id || ''))])].filter(Boolean);
// members that left: a directory exists and neither the GPN nor the e-mail is in it
function leftMembers(members) {
  const dir = directoryOf(view); if (!dir.size) return [];
  const mails = new Set([...dir.values()].map(p => normEmail(p.email)));
  return members.filter(m => !(gpnKey(m.gpn) && dir.has(gpnKey(m.gpn))) && !mails.has(normEmail(m.email)));
}
function vGroups() {
  const gv = groupIds().map(groupOf).filter(x => x.g), gs = gv.map(x => x.g).sort(byName), pend = new Set(gv.filter(x => x.pending).map(x => x.g.id));
  const rows = gs.map(g => {
    const used = groupUse(g.id), left = leftMembers(g.members).length, fresh = !cfg.groups[g.id];
    return `<tr><td><b>${esc(g.name)}</b>${pend.has(g.id) ? ' ' + AWAITING : ''}${g.description ? `<br><span class="muted small">${esc(g.description)}</span>` : ''}${left ? `<br><span class="src hand">${left} member${left === 1 ? '' : 's'} not in the HR directory any more</span>` : ''}</td>
      <td><span class="av-stack">${g.members.slice(0, 5).map(avatar).join('')}</span>${g.members.length > 5 ? ` <span class="muted small">+${g.members.length - 5}</span>` : ''}</td>
      <td>${g.members.length} member${g.members.length === 1 ? '' : 's'}</td><td>used by ${used} account${used === 1 ? '' : 's'}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-action="editGroup" data-id="${esc(g.id)}">Edit</button> <span ${used ? `title="Used by ${used} account${used === 1 ? '' : 's'}"` : ''}><button class="btn sm" data-action="removeGroup" data-id="${esc(g.id)}" ${used || fresh ? 'disabled' : ''}>Remove</button></span></td></tr>`;
  }).join('');
  return `<div class="card"><h2>Recipient groups <button class="btn sm primary" data-action="editGroup">New group</button></h2>
    ${gs.length ? `<table><thead><tr><th>Group</th><th></th><th>Members</th><th>Use</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted small">No groups yet. A group is a named set of people from the HR directory that can be picked as a reminder recipient.</p>'}
    <p class="hint" style="margin-top:.5rem">Changing a group changes the reminders of every account that uses it, from the next digest on. Groups are edited here; on an account you only pick them.</p></div>`;
}
function editGroup(id) {
  const g = id ? groupOf(id).g : null;
  ui.grp = { id: id || '', name: g ? g.name : '', description: g ? g.description : '', members: g ? g.members.map(m => ({ ...m })) : [], q: '', hl: 0, hits: [] };
  openModal(`<h3>${id ? 'Edit group' : 'New group'}</h3><div class="form">
    <label for="gr-n">Name</label><input id="gr-n" type="text" value="${esc(ui.grp.name)}">
    <label for="gr-d">Description</label><input id="gr-d" type="text" value="${esc(ui.grp.description)}">
    <label>Members</label><div class="field" id="grp-field"></div>
  </div><div class="actions"><button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="saveGroup">Save</button></div>`);
  grpDraw();
}
// the member chips and the input; the input keeps its focus because only the chips are redrawn
function grpDraw() {
  const f = $('#grp-field'); if (!f) return;
  const q = ui.grp.q, had = !!$('#grp-input');
  const chips = ui.grp.members.map(m => `<span class="chip">${avatar(m)}${esc(m.name || m.email)}<span class="x" title="Remove" data-action="grpRemove" data-email="${esc(m.email)}">×</span></span>`).join('') || '<span class="muted small">nobody yet</span>';
  if (!had) f.innerHTML = `<span id="grp-chips"></span><input id="grp-input" type="text" value="${esc(q)}" placeholder="Add a name or e-mail" autocomplete="off"><div id="grp-suggest"></div>`;
  $('#grp-chips').innerHTML = chips;
  $('#grp-suggest').innerHTML = rcptSuggestHTML(PICKERS['grp-input']);
  const el = $('#grp-input'); if (el) { if (el.value !== q) el.value = q; el.focus(); }
}
function grpAdd(e) {
  const dir = directoryOf(view), hit = e.gpn ? e : [...dir.values()].find(p => normEmail(p.email) === e.email);
  ui.grp.members.push({ name: e.from === 'typed' ? '' : e.name, email: e.email, ...(hit && hit.gpn ? { gpn: String(hit.gpn) } : {}) });
  ui.grp.q = ''; ui.grp.hl = 0; grpDraw();
}
async function saveGroup() {
  const g = ui.grp, name = $('#gr-n').value.trim();
  if (!name) { toast('Name is required'); return; }
  const id = g.id || (() => { const base = slug(name); return groupIds().includes(base) ? base + '-' + uid().slice(0, 4) : base; })();
  const r = await run({ type: 'group_upsert', id, name, description: $('#gr-d').value.trim(), members: g.members });
  if (!r.error) { closeModal(); ui.grp = null; toast('Group saved'); }
}

/* ---------- rotations ---------- */
const ROT_COLS = [
  { k: 'accountName', l: 'Account', r: i => `<b>${esc(i.accountName)}</b>` },
  { k: 'platform', l: 'Platform' }, { k: 'safe', l: 'Safe', r: i => i.safe ? esc(i.safe) : '<span class="pill">No safe</span>' }, { k: 'spokesperson', l: 'Spokesperson' }, { k: 'owner', l: 'Owner' },
  { k: 'lastRotated', l: 'Last rotated', r: i => fmtDate(i.lastRotated) },
  { k: 'due', l: 'Next due', r: i => fmtDate(i.due) + (i.computedDue ? ' <span class="muted small" title="Computed from last rotation + interval">calc.</span>' : '') },
  { k: 'recipients', l: 'Reminder to', r: recipientsCell, nosort: true, title: () => cfg.settings.reminderRecipients === 'team' ? 'What per-person mode would send' : '' },
  { k: 'daysLeft', l: 'Status', r: i => bucketPill(i.bucket, i.daysLeft) },
  { k: 'lastReminded', l: 'Last reminded', r: i => fmtDate(lastRemindedOf(i)), sv: i => lastRemindedOf(i) },
  { k: 'assigned', l: 'Assigned', r: assignedCell, sv: i => i.assigned && i.assigned.name },
  { k: 'notes', l: '', r: notesCell, nosort: true }
];
const lastRemindedOf = i => (cfg.lastReminded || {})[i.key] || '';
const safesOf = items => [...new Set(items.map(i => i.safe).filter(Boolean))].sort().map(x => [x, x]);
function vRotations() {
  const t = 'rotations', q = fval(t, 'q'), b = fval(t, 'b'), pl = fval(t, 'platform'), sf = fval(t, 'safe');
  if (!ui.sort[t]) ui.sort[t] = { k: 'daysLeft', d: 1 };
  const items = sortItems(t, view.rotations.filter(i => textMatch(q, i.accountName, i.spokesperson, i.owner, i.platform, i.safe) && (!b || i.bucket === b) && (!pl || i.platform === pl) && (!sf || i.safe === sf)), ROT_COLS);
  const cov = rotationReminders(cfg, view, new Date()).coverage;
  const covLine = cov.accounts ? `<p class="hint" id="coverage">Person found for ${cov.byHand + cov.byList + cov.byRule} of ${cov.accounts} accounts (${cov.byHand} by hand, ${cov.byList} list, ${cov.byRule} rule) · ${cov.none} go to the team mailbox</p>` : '';
  return `<div class="card"><h2>Credential rotations <small>${items.length} of ${view.rotations.length}</small></h2>
    ${covLine}<div class="toolbar">${searchBox(t, 'Account, spokesperson, owner…')}
      ${selectFilter(t, 'b', 'Status', [['overdue', 'Overdue'], ['week', '≤ ' + cfg.settings.warnDays + ' days'], ['month', '≤ ' + cfg.settings.dueSoonDays + ' days'], ['ok', 'OK'], ['unknown', 'No date']])}
      ${selectFilter(t, 'platform', 'Platform', platforms(view.rotations))}
      ${selectFilter(t, 'safe', 'Safe', safesOf(view.rotations))}
      <span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="${t}">Export CSV</button></div>
    ${tableHTML(t, ROT_COLS, items, view.rotations.length ? 'No rotation matches the filter.' : 'No rotation data imported yet.')}</div>`;
}

/* ---------- requests ---------- */
const REQ_COLS = [
  { k: 'requestId', l: 'Request', r: i => `<span style="white-space:nowrap">${esc(i.requestId || '—')}</span>` },
  { k: 'accountName', l: 'Account', r: i => `<b>${esc(i.accountName)}</b>` }, { k: 'platform', l: 'Platform' },
  { k: 'requestType', l: 'Type' }, { k: 'requestedFor', l: 'For' },
  { k: 'requestedAt', l: 'Requested', r: i => fmtDate(i.requestedAt) },
  { k: 'age', l: 'Age', num: true, r: i => i.age == null ? '—' : `<span class="${i.status === 'pending' && i.age >= cfg.settings.oldRequestDays ? 'pill p-amber' : ''}">${i.age} d</span>` },
  { k: 'roles', l: 'Approver roles', r: i => i.roles.length ? tags(i.roles.map(r => r.name)) : '<span class="pill p-red">No role defined</span>', sv: i => i.roles.map(r => r.name).join() },
  { k: 'status', l: 'Status', r: i => reqStatusPill(i), sv: i => reqStatus(i)[1] },
  { k: 'assigned', l: 'Assigned', r: assignedCell, sv: i => i.assigned && i.assigned.name }
];
function vRequests() {
  const t = 'requests', q = fval(t, 'q'), pl = fval(t, 'platform');
  if (!ui.sort[t]) ui.sort[t] = { k: 'age', d: -1 };
  const items = sortItems(t, view.requests.filter(i => (ui.showAll || i.status === 'pending') && textMatch(q, i.requestId, i.accountName, i.requestedFor, i.requestedBy, i.requestType) && (!pl || i.platform === pl)), REQ_COLS);
  return `<div class="card"><h2>Requests <small>${items.length} shown</small></h2>
    <div class="toolbar">${searchBox(t, 'Request, account, person…')}
      ${selectFilter(t, 'platform', 'Platform', platforms(view.requests))}
      <label class="chk"><input type="checkbox" data-change="showAll" ${ui.showAll ? 'checked' : ''}> Include closed</label>
      <span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="${t}">Export CSV</button></div>
    ${tableHTML(t, REQ_COLS, items, view.requests.length ? 'No request matches the filter.' : 'No request data imported yet.')}</div>`;
}

/* ---------- access ---------- */
const ACC_COLS = [
  { k: 'person', l: 'Person', r: i => `<b>${esc(i.person)}</b>` }, { k: 'accountName', l: 'Account' }, { k: 'platform', l: 'Platform' },
  { k: 'accessRole', l: 'Access role' }, { k: 'grantedAt', l: 'Granted', r: i => fmtDate(i.grantedAt) },
  { k: 'expiresAt', l: 'Expires', r: i => fmtDate(i.expiresAt) },
  { k: 'daysLeft', l: 'Status', r: i => bucketPill(i.bucket, i.expiresAt ? i.daysLeft : null) },
  { k: 'notes', l: '', r: notesCell, nosort: true }
];
function vAccess() {
  const t = 'access', q = fval(t, 'q'), b = fval(t, 'b'), pl = fval(t, 'platform');
  if (!ui.sort[t]) ui.sort[t] = { k: 'daysLeft', d: 1 };
  const inB = i => !b || (b === 'soon' ? ['expired', 'week', 'month'].includes(i.bucket) : i.bucket === b);
  const items = sortItems(t, view.access.filter(i => textMatch(q, i.person, i.accountName, i.accessRole, i.platform) && inB(i) && (!pl || i.platform === pl)), ACC_COLS);
  return `<div class="card"><h2>Who has access <small>${items.length} of ${view.access.length}</small></h2>
    <div class="toolbar">${searchBox(t, 'Person, account, role…')}
      ${selectFilter(t, 'b', 'Expiry', [['soon', 'Expired or ≤ ' + cfg.settings.dueSoonDays + ' days'], ['expired', 'Expired'], ['week', '≤ ' + cfg.settings.warnDays + ' days'], ['ok', 'OK'], ['none', 'No expiry']])}
      ${selectFilter(t, 'platform', 'Platform', platforms(view.access))}
      <span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="${t}">Export CSV</button></div>
    ${tableHTML(t, ACC_COLS, items, view.access.length ? 'No entry matches the filter.' : 'No access data imported yet.')}</div>`;
}

/* ---------- accounts ---------- */
function accountsList() {
  const m = new Map();
  const get = i => { if (!m.has(i.accountKey)) m.set(i.accountKey, { key: 'acct:' + i.accountKey, accountKey: i.accountKey, accountName: i.accountName, platform: i.platform || '', spokesperson: '', rotation: null, holders: [], requests: [] }); return m.get(i.accountKey); };
  view.rotations.forEach(r => { const a = get(r); a.rotation = !a.rotation || (r.daysLeft ?? 1e9) < (a.rotation.daysLeft ?? 1e9) ? r : a.rotation; a.spokesperson = a.spokesperson || r.spokesperson || ''; });
  view.access.forEach(x => get(x).holders.push(x));
  view.requests.filter(r => r.status === 'pending').forEach(r => get(r).requests.push(r));
  return [...m.values()];
}
const ACCT_COLS = [
  { k: 'accountName', l: 'Account', r: i => `<b>${esc(i.accountName)}</b>` }, { k: 'platform', l: 'Platform' }, { k: 'spokesperson', l: 'Spokesperson' },
  { k: 'rot', l: 'Next rotation', r: i => i.rotation ? `${fmtDate(i.rotation.due)} ${bucketPill(i.rotation.bucket, i.rotation.daysLeft)}` : '<span class="muted">not in rotation data</span>', sv: i => i.rotation ? i.rotation.daysLeft : null },
  { k: 'holders', l: 'People with access', num: true, r: i => i.holders.length, sv: i => i.holders.length },
  { k: 'requests', l: 'Pending requests', num: true, r: i => i.requests.length ? `<span class="pill p-amber">${i.requests.length}</span>` : '0', sv: i => i.requests.length }
];
function vAccounts() {
  const t = 'accounts', q = fval(t, 'q'), pl = fval(t, 'platform');
  if (!ui.sort[t]) ui.sort[t] = { k: 'rot', d: 1 };
  const all = accountsList();
  const items = sortItems(t, all.filter(i => textMatch(q, i.accountName, i.spokesperson, i.platform) && (!pl || i.platform === pl)), ACCT_COLS);
  return `<div class="card"><h2>Accounts <small>combined from all sources · ${items.length} of ${all.length}</small></h2>
    <div class="toolbar">${searchBox(t, 'Account or spokesperson…')}${selectFilter(t, 'platform', 'Platform', platforms(all))}
      <span class="spacer"></span><span class="hint">Same account under different names? Join them with an alias in Settings.</span></div>
    ${tableHTML(t, ACCT_COLS, items, 'No accounts yet.')}</div>`;
}

/* ---------- import ---------- */
function vImport() {
  const rows = view.sources.map(x => `<tr>
      <td><b>${esc(x.src.name)}</b></td><td>${esc(KINDS[x.src.kind].label)}</td>
      <td>${tags(Object.entries(x.src.mapping || {}).map(([f, c]) => c))}</td>
      <td>${x.latest ? `${fmtTs(x.latest.importedAt)}<br><span class="muted small">${esc(x.latest.importedBy)} · ${esc(x.latest.fileName)}</span>` : '<span class="muted">never</span>'}</td>
      <td class="num">${x.latest ? x.latest.rowCount : '—'}</td>
      <td>${!x.latest ? '<span class="pill p-grey">No data</span>' : x.stale ? '<span class="pill p-amber">Stale</span>' : '<span class="pill p-green">Fresh</span>'}</td>
      <td><button class="btn sm" data-action="removeSource" data-id="${esc(x.src.id)}">Remove</button></td></tr>`).join('');
  // history: the admitted imports and every other one (pending, not from an Importer, conflict, ...) with its pill
  const hist = [...cfg.imports, ...(cfg.otherImports || [])].sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 15).map(i => `<tr><td>${fmtTs(i.importedAt)}</td><td>${esc(i.sourceName)}</td><td>${esc(i.fileName)}</td><td class="num">${i.rowCount}</td><td>${esc(i.importedBy)}</td>${demoMode() ? '' : `<td>${pills(importBadges(i.id, i._file, true))}</td>`}</tr>`).join('');
  return `<div class="card"><h2>Import an export <small>CSV, TSV, XLSX or JSON from a source tool</small></h2>
      ${canImport() ? `<div class="drop" id="drop"><p><b>Drop an export file here</b> or <label class="btn link" style="cursor:pointer">choose a file<input type="file" id="fileIn" accept=".csv,.tsv,.txt,.xlsx,.json" hidden></label></p>
      <p class="hint">The file is read in this browser only. Only the columns you map are saved; everything else is dropped.${demoMode() ? '' : ' A new import reaches the lists once its sign-in is confirmed (a few minutes); until then the history shows it as "Awaiting confirmation".'}</p></div>` : '<div class="empty">Only people with the Importer role can import. Ask an admin to grant it in Settings › People.</div>'}</div>
    <div class="card"><h2>Sources <small>one per source tool; the mapping is remembered</small></h2>
      ${view.sources.length ? `<div class="scroll"><table><thead><tr><th>Source</th><th>Kind</th><th>Mapped columns</th><th>Last import</th><th class="num">Rows</th><th>Freshness</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No sources yet. Your first import creates one.</div>'}</div>
    <div class="card"><h2>Import history${demoMode() ? '' : ' <small>decisions are judged only against confirmed imports</small>'}</h2>${hist ? `<div class="scroll"><table><thead><tr><th>When</th><th>Source</th><th>File</th><th class="num">Rows</th><th>By</th>${demoMode() ? '' : '<th>Sign-in</th>'}</tr></thead><tbody>${hist}</tbody></table></div>` : '<div class="empty">No imports yet.</div>'}</div>`;
}

/* ---------- activity ---------- */
function describeEvent(e) {
  const p = e.payload || {}, it = p.itemKey && view.byKey.get(p.itemKey);
  const what = it ? `${KINDS[it.kind].single.toLowerCase()} ${it.accountName}${it.requestId ? ' (' + it.requestId + ')' : ''}` : (p.itemKey || '');
  switch (e.type) {
    case 'note_added': return `added a note on ${what}: “${p.text}”`;
    case 'item_assigned': return `assigned ${what} to ${(cfg.people[p.personId] || {}).name || 'nobody'}`;
    case 'decision_recorded': return `${p.decision === 'approved' ? 'approved' : 'rejected'} ${what}${p.comment ? ': “' + p.comment + '”' : ''}`;
    case 'person_upsert': return `saved person ${p.name}`;
    case 'person_remove': return `removed a person`;
    case 'role_upsert': return `saved role ${p.name}`;
    case 'role_remove': return `removed a role`;
    case 'workspace_initialized': return `set up the workspace`;
    case 'sign_in_check': return `opened the tool in a new browser (sign-in check)`;
    case 'approval_requested': return `sent ${what} to approvers (${(p.approverEmails || []).join(', ')})`;
    case 'approval_completed': return `${p.outcome === 'approved' ? 'approved' : 'rejected'} ${what} via Power Automate — ${(p.responses || []).map(r => (r.name || r.email) + ': ' + r.response).join('; ')}`;
    case 'reminder_requested': return `asked for a reminder by hand to ${list(p.to).join(', ') || '—'}${p.test ? ' (test)' : ''}`;
    case 'reminder_sent': {
      const n = list(p.itemKeys).length, ac = `${n} account${n === 1 ? '' : 's'}`, to = list(p.to).join(', ');
      return p.kind === 'test' ? `Test mail to ${to}` : p.kind === 'escalation' ? `Escalation level ${p.level || 2} sent to ${to} (${ac})` : p.kind === 'manual' ? `Reminder by hand sent to ${to}` : p.kind === 'person' ? `Reminder sent to ${to} (${ac})` : p.kind === 'no-recipient' ? `Reminder sent to the team mailbox, no person found (${ac})`
        : p.kind === 'team' ? `Reminder sent to the team mailbox (${ac})` : p.kind === 'held' ? 'Reminders held: exports too old' : `Reminder event (${p.kind == null ? 'unknown' : p.kind})`;
    }
    case 'settings_set': return `changed setting ${p.key} to ${typeof p.value === 'object' ? JSON.stringify(p.value) : p.value}`;
    case 'source_upsert': return `saved source ${p.name} (${p.kind})`;
    case 'source_remove': return `removed a source`;
    case 'alias_set': return `set alias ${p.alias} → ${p.canonical}`;
    case 'recipients_set': return `set the reminder recipients of ${p.label || p.accountKey}: ${(p.to || []).map(x => x.group ? 'group ' + x.group : x.name || x.email).join(', ') || 'nobody'}`;
    case 'recipients_reset': return `reset the reminder recipients of ${p.label || p.accountKey} to the list`;
    case 'group_upsert': return `saved recipient group ${p.name} (${list(p.members).length} members)`;
    case 'group_remove': return `removed a recipient group`;
    case 'alias_remove': return `removed alias ${p.alias}`;
    default: return e.type;
  }
}
// Every event and import with how its sign-in came out; stamps whose file is missing (R9) are listed softly, since
// OneDrive can deliver a stamp before the file it belongs to. When the stamp carries the content (R13), the row
// describes that content (what counts), not the file, and a missing file still counts.
function activityRows() {
  const missing = (cfg.invalid || []).filter(x => x.type === 'deleted' || x.type === 'deleted-import').map(x => {
    const imp = x.type === 'deleted-import', st = data.stamps[(imp ? 'import-' : '') + x.eventId] || {};
    const body = !imp && x.stillCounts && cfg.bodies[x.eventId];
    const what = body ? describeEvent(body) + ' — ' : '';
    const tail = x.stillCounts ? 'the confirmed original still counts' : 'it may still be syncing; if it stays, someone deleted it';
    return { at: String(st.created || ''), by: body ? body.by : st.createdBy || '—', text: `${what}${imp ? 'import' : 'event'} file missing — ${tail} (${x.eventId})`, key: body && body.payload && body.payload.itemKey, badges: [...(body ? eventBadges(x.eventId) : []), ['p-grey', 'File missing']] };
  });
  return [
    ...data.events.map(e => {
      const copy = (cfg.copies || []).some(x => x.kind === 'event' && x.id === String(e.id) && x.file === e._file);
      const shown = (!copy && cfg.bodies && cfg.bodies[e.id]) || e;
      return { at: String(shown.at || ''), by: shown.by, account: e.account || '', text: describeEvent(shown), key: shown.payload && shown.payload.itemKey, badges: eventBadges(e.id, e._file) };
    }),
    ...data.imports.map(i => ({ at: String(i.importedAt || ''), by: i.importedBy, text: `imported ${i.rowCount} rows into ${i.sourceName} from ${i.fileName}`, badges: importBadges(i.id, i._file) })),
    ...missing
  ].sort((a, b) => b.at.localeCompare(a.at));
}
function vActivity() {
  const t = 'activity', q = fval(t, 'q');
  const rows = activityRows().filter(r => textMatch(q, r.by, r.text, badgeText(r.badges)));
  const signin = !demoMode();
  return `<div class="card"><h2>Activity <small>${store && store.mode === 'lists' ? 'every change is an item in AA_Events; “signed in as” is the SharePoint account that wrote it' : 'every change is a separate file in the shared folder; the identity flow confirms who wrote each one'}</small></h2>
    <div class="toolbar">${searchBox(t, 'Person, text or status…')}<span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="activity">Export CSV</button></div>
    ${rows.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th>${signin ? '<th>Sign-in</th>' : ''}</tr></thead><tbody>${rows.slice(0, 400).map(r => `<tr class="${r.key && view.byKey.has(r.key) ? 'click' : ''}" ${r.key && view.byKey.has(r.key) ? `data-action="open" data-key="${esc(r.key)}"` : ''}><td style="white-space:nowrap">${fmtTs(r.at)}</td><td>${esc(r.by)}${r.account ? `<br><span class="muted small">signed in as ${esc(r.account)}</span>` : ''}</td><td>${esc(r.text)}${!signin && r.badges.length ? ' ' + pills(r.badges) : ''}</td>${signin ? `<td>${pills(r.badges)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">No activity.</div>'}</div>`;
}

/* ---------- settings ---------- */
const AA = 'access-approvals';
const byName = (a, b) => a.name.localeCompare(b.name);
// A role's grant for one workflow stage (a grant without stage covers every stage of its workflow)
const grantOf = (r, wf, stage) => (r.grants || []).find(g => g.workflow === wf && (!g.stage || g.stage === stage)) || null;
const matchText = v => (v === '*' || v == null ? '*' : list(v).join(', '));
const matchTags = v => tags(v === '*' || v == null ? ['all'] : list(v));
const pickMatch = v => { const l = list(v); return !l.length || l.includes('*') ? '*' : l; };
const FIELD_LABEL = { requestType: 'Request types', platform: 'Platforms' };
// item fields the grants of a workflow match on (Access Approvals: request type x platform)
const matchFields = wf => { const f = new Set(wf === AA ? ['requestType', 'platform'] : []); Object.values(cfg.roles).forEach(r => (r.grants || []).filter(g => g.workflow === wf).forEach(g => Object.keys(g.match || {}).forEach(k => f.add(k)))); return [...f]; };
// requestTypes/platforms mirror the Access Approvals grant (older readers and the configuration file); grants decide
const legacyOf = r => { const g = grantOf(r, AA, 'decide'); return g ? { ...r, requestTypes: list(matchText(g.match && g.match.requestType)), platforms: list(matchText(g.match && g.match.platform)) } : r; };
const SOD = [['noSelfDecision', 'The requester and the person concerned may not decide'], ['onePersonOneStage', 'One stage per person'], ['distinctApprovers', 'Approvals must come from different people']];

function vSettings() {
  const sub = ui.settingsSub || 'general', ro = !canConfigure();
  return `<div class="subtabs">${[['general', 'People, roles and rules'], ['workflows', 'Workflows']].map(([id, l]) => `<button class="${sub === id ? 'active' : ''}" data-action="settingsTab" data-sub="${id}">${l}</button>`).join('')}</div>
    ${ro ? '<div class="banner info">Only admins can change this. You see the configuration as it is; ask an admin for changes.</div>' : ''}
    ${notApplied()}
    ${sub === 'workflows' ? vWorkflows(ro) : `<fieldset class="plain" ${ro ? 'disabled' : ''}>${vGeneral()}</fieldset>`}`;
}
// configuration events that are shown but not applied: awaiting their sign-in, from a non-admin, changed, refused
function notApplied() {
  const xs = data.events.filter(e => CONFIG_TYPES.includes(e.type) && cfg.validity[e.id] && cfg.validity[e.id].status !== 'valid').sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!xs.length) return '';
  return `<div class="card"><h2>Configuration changes not applied <small>shown, not counted · pending ones count once the sign-in is confirmed</small></h2>
    <div class="scroll"><table><tbody>${xs.slice(0, 30).map(e => `<tr><td style="white-space:nowrap">${fmtTs(e.at)}</td><td>${esc(e.by)}</td><td>${esc(describeEvent(e))}</td><td>${pills(eventBadges(e.id))}</td></tr>`).join('')}</tbody></table></div></div>`;
}
function vGeneral() {
  const c = cfg, s = c.settings;
  const roles = Object.values(c.roles).sort((a, b) => (b.builtIn ? 1 : 0) - (a.builtIn ? 1 : 0) || byName(a, b));  // built-in roles (Admin, Importer) first, read-only
  const people = Object.values(c.people).sort(byName);
  const plat = Object.entries(s.platformRotationDays || {}).map(([k, v]) => `${k}=${v}`).join(', ');
  const mode = approvalModeOf(c, AA), req = requiredOf(c, AA, 'decide');
  return `<div class="grid2">
    <div class="card"><h2>People <button class="btn sm primary" data-action="editPerson">Add person</button></h2>
      ${people.length ? `<table><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead><tbody>${people.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.email || '')}</td><td>${tags((p.roles || []).map(r => (c.roles[r] || {}).name).filter(Boolean))}</td><td style="white-space:nowrap"><button class="btn sm" data-action="editPerson" data-id="${esc(p.id)}">Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No people yet. Add your team, then everyone picks their name at the top right.</div>'}
      <p class="hint" style="margin-top:.5rem">"You are" is not a login: it labels your entries. ${store && store.identity === 'stamp' ? 'What counts is the sign-in the identity flow confirms for each file, matched to a person by e-mail.' : store && store.identity === 'author' ? 'What counts is the SharePoint account that wrote each item, matched to a person by e-mail.' : 'In the demo every entry counts.'}</p></div>
    <div class="card"><h2>Roles — who may approve what <button class="btn sm primary" data-action="editRole">Add role</button></h2>
      ${roles.length ? `<table><thead><tr><th>Role</th><th>Request types</th><th>Platforms</th><th class="num">People</th><th></th></tr></thead><tbody>${roles.map(r => { const g = grantOf(r, AA, 'decide'); return `<tr><td><b>${esc(r.name)}</b>${r.builtIn ? ' <span class="tag">Built-in</span>' : ''}<br><span class="muted small">${esc(r.description || '')}</span></td>${g ? `<td>${matchTags(g.match && g.match.requestType)}</td><td>${matchTags(g.match && g.match.platform)}</td>` : '<td colspan="2"><span class="muted small">no Access Approvals grant</span></td>'}<td class="num">${people.filter(p => (p.roles || []).includes(r.id)).length}</td><td>${r.builtIn ? '' : `<button class="btn sm" data-action="editRole" data-id="${esc(r.id)}">Edit</button>`}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No roles.</div>'}
      <p class="hint" style="margin-top:.5rem">A request can be approved by anyone holding a role whose request types and platforms both match it. Nobody can approve a request for themselves. All grants per workflow stage: Settings › Workflows.</p></div>
  </div>
  ${vGroups()}
  <div class="grid2">
    <div class="card"><h2>Rules and thresholds</h2>
      <div class="form">
        <label for="s-def">Rotation interval (days)</label><input id="s-def" type="number" min="1" value="${esc(s.defaultRotationDays)}" data-setting="defaultRotationDays">
        <label for="s-plat">Per platform</label><div><input id="s-plat" type="text" style="width:100%" value="${esc(plat)}" data-setting="platformRotationDays" placeholder="e.g. LinkedIn=90, X=60"><div class="hint">Used when an export only has the last rotation date.</div></div>
        <label for="s-warn">"Urgent" within (days)</label><input id="s-warn" type="number" min="1" value="${esc(s.warnDays)}" data-setting="warnDays">
        <label for="s-soon">"Due soon" within (days)</label><input id="s-soon" type="number" min="1" value="${esc(s.dueSoonDays)}" data-setting="dueSoonDays">
        <label for="s-old">Flag requests older than (days)</label><input id="s-old" type="number" min="1" value="${esc(s.oldRequestDays)}" data-setting="oldRequestDays">
        <label for="s-stale">Source is stale after (days)</label><input id="s-stale" type="number" min="1" value="${esc(s.staleAfterDays)}" data-setting="staleAfterDays">
        <label for="s-base">Days to decision in the e-mail process (baseline)</label><div><input id="s-base" type="number" min="0" value="${s.baselineDaysToDecision == null ? '' : esc(s.baselineDaysToDecision)}" data-setting="baselineDaysToDecision"><div class="hint">Optional. Shown next to the median in the Overview.</div></div>
        <label for="s-mode">Approvals are decided</label><div><select id="s-mode" data-setting="approvalMode"><option value="tool" ${mode !== 'flow' ? 'selected' : ''}>In this tool</option><option value="flow" ${mode === 'flow' ? 'selected' : ''}>Via Power Automate (Teams/Outlook)</option></select><div class="hint">Needs the approval flow: power-automate/approval-flow.md</div></div>
        <label for="s-req">Approvals needed</label><select id="s-req" data-setting="requiredApprovals">${[...new Set([1, 2, req])].map(n => `<option value="${n}" ${n === req ? 'selected' : ''}>${n === 1 ? '1 person' : n === 2 ? '2 people (four-eyes)' : n + ' people'}</option>`).join('')}</select>
      </div>
      <p class="hint" style="margin-top:.5rem">The last two are the Access Approvals workflow's; a change is a new version (Settings › Workflows) and applies to requests imported after it.</p>
    </div>
    <div class="card"><h2>Account aliases <small>join the same account across tools</small></h2>
      <div class="toolbar"><input type="text" id="al-a" placeholder="Name in an export, e.g. CEO LinkedIn"><span>→</span><input type="text" id="al-c" placeholder="Canonical name, e.g. @ceo_office"><button class="btn sm" data-action="addAlias">Add</button></div>
      ${Object.values(c.aliases).length ? `<table><tbody>${Object.values(c.aliases).map(a => `<tr><td>${esc(a.alias)}</td><td>→ <b>${esc(a.canonical)}</b></td><td><button class="btn sm" data-action="removeAlias" data-alias="${esc(a.alias)}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No aliases.</div>'}
      <h2 style="margin-top:1rem">Configuration backup</h2>
      <p class="small">Export roles, people, rules, sources and aliases as one JSON file, or load such a file into another folder.</p>
      <div class="toolbar" style="margin-top:.5rem"><button class="btn sm" data-action="exportConfig">Export configuration</button><label class="btn sm">Import configuration<input type="file" id="cfgIn" accept=".json" hidden></label></div></div>
  </div>
  <div class="card"><h2>Rotation reminders</h2>
      <div class="form">
        <label for="s-rlead">Remind from (days before due)</label><input id="s-rlead" type="number" min="1" value="${esc(s.reminderLeadDays)}" data-setting="reminderLeadDays">
        <label for="s-rmax">Hold reminders when an import is older than (days)</label><div><input id="s-rmax" type="number" min="1" value="${esc(s.reminderMaxImportAgeDays)}" data-setting="reminderMaxImportAgeDays"><div class="hint">The team gets a warning instead.</div></div>
        <label for="s-rrec">Recipients</label><select id="s-rrec" data-setting="reminderRecipients"><option value="team" ${s.reminderRecipients !== 'person' ? 'selected' : ''}>Team mailbox only</option><option value="person" ${s.reminderRecipients === 'person' ? 'selected' : ''}>Per person (team mailbox in CC)</option></select>
        <label for="s-rrule">Recipient rule</label><div><select id="s-rrule" data-setting="reminderRule">${[['off', 'Off'], ['modifier', 'Last modifier'], ['owner', 'Owner (from the object name)'], ['both', 'Both, last modifier first']].map(([k, l]) => `<option value="${k}" ${(s.reminderRule || 'off') === k ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="hint">Looks the person up in the HR directory when the account has no hand-set or listed recipient.</div></div>
        <label for="s-rmail">Team mailbox</label><div><input id="s-rmail" type="text" style="width:100%" value="${esc(s.reminderTeamMailbox || '')}" data-setting="reminderTeamMailbox" placeholder="e.g. team@example.com"><div class="hint">Team mailbox only: one weekly mail goes here, grouped by safe. Per person: in CC on every person's mail, and it gets the mail for accounts without a person. Several addresses: separate with commas.</div></div>
        <label for="s-rtest">Send all reminders to (test)</label><div><input id="s-rtest" type="text" style="width:100%" value="${esc(s.reminderTestRecipient || '')}" data-setting="reminderTestRecipient" placeholder="e.g. you@example.com"><div class="hint">While set, every reminder goes only to this address, marked [TEST].</div></div>
      </div>
    </div>
  <div class="card"><h2>Escalation and reminders by hand <small>each needs its own flow: power-automate/rotation-escalation-flow.md</small></h2>
      <div class="form">
        <label for="s-resc">Escalate overdue passwords</label><div><select id="s-resc" data-setting="reminderEscalation"><option value="off" ${s.reminderEscalation === 'on' ? '' : 'selected'}>Off</option><option value="on" ${s.reminderEscalation === 'on' ? 'selected' : ''}>On</option></select><div class="hint">Level 2, once a password is overdue: the line manager of the responsible person gets a mail (per-person recipients and the HR directory). Level 3: the head of team.</div></div>
        <label for="s-rhead">Head of team (level 3)</label><div><input id="s-rhead" type="text" style="width:100%" value="${esc(s.reminderHeadOfTeam || '')}" data-setting="reminderHeadOfTeam" placeholder="e.g. head@example.com"><div class="hint">Empty: no level 3.</div></div>
        <label for="s-rl3">Level 3 from (days overdue)</label><input id="s-rl3" type="number" min="1" value="${esc(s.reminderLevel3Days)}" data-setting="reminderLevel3Days">
        <label for="s-rnow">Send a reminder by hand</label><div><select id="s-rnow" data-setting="reminderSendNow"><option value="off" ${s.reminderSendNow === 'on' ? '' : 'selected'}>Off</option><option value="on" ${s.reminderSendNow === 'on' ? 'selected' : ''}>On</option></select><div class="hint">Admins and Importers get “Send reminder now” on an account. Switch it on once the flow “rotation reminder by hand” runs; without the flow nothing is sent.</div></div>
      </div>
    </div>
  <div class="actions" style="display:flex;justify-content:flex-end;margin-top:.75rem"><button class="btn primary" data-action="saveSettings">Save settings</button></div>`;
}

/* ---------- settings › workflows (spec 5.5) ---------- */
// a definition as path -> value (stages keyed by their id), for the field-by-field diff between versions
function flatDef(o, p = '', out = {}) {
  if (Array.isArray(o) && o.length && o.every(x => x && typeof x === 'object' && x.id)) o.forEach(({ id, ...rest }) => flatDef(rest, p + '.' + id, out));
  else if (o && typeof o === 'object' && !Array.isArray(o)) Object.keys(o).forEach(k => flatDef(o[k], p ? p + '.' + k : k, out));
  else out[p] = o;
  return out;
}
const fmtVal = v => (v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function defDiff(a, b) {
  const x = flatDef(a || {}), y = flatDef(b || {});
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(k => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map(k => `${k}: ${fmtVal(x[k])} → ${fmtVal(y[k])}`);
}
// configuration events for this workflow that are not applied (yet): a definition, or the legacy settings behind it
const wfEvents = wf => data.events.filter(e => cfg.validity[e.id] && cfg.validity[e.id].status !== 'valid'
  && ((e.type === 'workflow_upsert' && (e.payload || {}).id === wf) || (wf === AA && e.type === 'settings_set' && ['requiredApprovals', 'approvalMode'].includes((e.payload || {}).key))));
function vWorkflows(ro) {
  const ids = Object.keys(cfg.workflows);
  if (!ids.length) return '<div class="card"><div class="empty">No workflows.</div></div>';
  const wf = ids.includes(ui.wf) ? ui.wf : ids[0], w = cfg.workflows[wf], def = w.current, cur = w.versions[w.versions.length - 1];
  const dis = ro ? 'disabled' : '';
  const roles = Object.values(cfg.roles).filter(r => !r.builtIn).sort(byName), fields = matchFields(wf), sod = sodOf(cfg, wf);
  const stages = def.stages.map((st, i) => {
    const req = Number(st.required);
    const rows = roles.map(r => { const g = grantOf(r, wf, st.id), at = `data-role="${esc(r.id)}" data-stage="${esc(st.id)}"`;
      return `<tr><td><label class="chk"><input type="checkbox" class="wf-g" ${at} ${g ? 'checked' : ''} ${dis}> ${esc(r.name)}</label></td>${fields.map(f => `<td><input type="text" class="wf-m" ${at} data-field="${esc(f)}" value="${esc(g ? matchText((g.match || {})[f]) : '*')}" style="width:100%" ${dis}></td>`).join('')}<td class="num">${peopleWithRoles(cfg, [r]).length}</td></tr>`; }).join('');
    return `<div class="stage"><div class="stage-h"><b>${i + 1} · ${esc(st.name || st.id)}</b><label class="small">needs <select id="wf-req-${esc(st.id)}" ${dis}>${[...new Set([1, 2, 3, 4, 5, req])].map(n => `<option value="${n}" ${n === req ? 'selected' : ''}>${n}${n === 2 ? ' (four-eyes)' : ''}</option>`).join('')}</select> approval${req > 1 ? 's' : ''}</label></div>
      <table><thead><tr><th>Roles that may decide</th>${fields.map(f => `<th>${esc(FIELD_LABEL[f] || f)}</th>`).join('')}<th class="num">People</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="${fields.length + 2}" class="muted">No roles yet.</td></tr>`}</tbody></table></div>`;
  }).join('');
  const pending = wfEvents(wf).map(e => `<tr><td>—</td><td style="white-space:nowrap">${fmtTs(e.at)}</td><td>${esc(e.by)}</td><td>${pills(eventBadges(e.id))}<div class="small">${esc(e.type === 'workflow_upsert' ? defDiff(def, e.payload).join('; ') || 'no change' : describeEvent(e))}</div></td></tr>`).join('');
  const hist = [...w.versions].reverse().map(x => { const prev = w.versions[x.version - 2]; const d = prev ? defDiff(prev.def, x.def) : [];
    return `<tr><td><b>v${x.version}</b></td><td style="white-space:nowrap">${x.at ? fmtTs(x.at) : 'bundled'}</td><td>${esc(x.by || '')}</td><td class="small">${prev ? (d.length ? d.map(esc).join('<br>') : 'no change') : 'first version'}</td></tr>`; }).join('');
  const reqs = view.requests.filter(r => r.status === 'pending' && ((cfg.sources[r.sourceId] || {}).workflow || AA) === wf);
  const pick = reqs.find(r => r.key === ui.who);
  return `<div class="wf-grid">
    <div class="card wf-list"><h2>Workflows</h2>${ids.map(id => `<button class="${id === wf ? 'active' : ''}" data-action="pickWorkflow" data-wf="${esc(id)}">${esc(cfg.workflows[id].current.name)}</button>`).join('')}</div>
    <div>
      <div class="card"><h2>${esc(def.name)} <small>v${cur.version} · ${cur.at ? `changed ${fmtTs(cur.at)} by ${esc(cur.by)}` : 'bundled definition'}</small></h2>
        <h4>Stages</h4>${stages}
        <h4>Rules</h4><div>${SOD.map(([k, l]) => `<label class="chk"><input type="checkbox" id="wf-sod-${k}" ${sod[k] ? 'checked' : ''} ${dis}> ${esc(l)}</label>`).join('')}</div>
        <div class="form" style="margin-top:.6rem"><label for="wf-mode">Approvals are decided</label><select id="wf-mode" style="max-width:320px" ${dis}><option value="tool" ${def.approvalMode !== 'flow' ? 'selected' : ''}>In this tool</option><option value="flow" ${def.approvalMode === 'flow' ? 'selected' : ''}>Via Power Automate (Teams/Outlook)</option></select></div>
        <div class="actions" style="display:flex;justify-content:flex-end;align-items:center;gap:.75rem;margin-top:.75rem"><span class="hint">Definition changes (stages, approvals needed, rules, mode) make a new version that applies to items imported after it; items in flight keep v${cur.version}. Role grants live on the roles: they apply at once, also to items in flight, and are recorded in Activity, not here.</span><button class="btn primary" data-action="saveWorkflow" data-wf="${esc(wf)}" ${dis}>Save as v${cur.version + 1}</button></div></div>
      <div class="card"><h2>Who could approve? <small>a current request, the people per stage</small></h2>
        <select id="wf-who" data-change="who" style="min-width:320px"><option value="">— pick a current request —</option>${reqs.map(r => `<option value="${esc(r.key)}" ${pick && pick.key === r.key ? 'selected' : ''}>${esc([r.requestId, r.accountName, r.requestType].filter(Boolean).join(' · '))}</option>`).join('')}</select>
        <div id="wf-who-out" style="margin-top:.6rem">${pick ? whoCould(wf, pick) : `<span class="muted small">${reqs.length ? 'Pick a request to see who may decide it now.' : 'No pending request in this workflow.'}</span>`}</div></div>
      <div class="card"><h2>Version history <small>definition changes only; role grant changes are in Activity</small></h2>
        <div class="scroll" id="wf-history"><table><thead><tr><th>Version</th><th>When</th><th>By</th><th>Changes</th></tr></thead><tbody>${pending}${hist}</tbody></table></div></div>
      ${wf === AA ? `<div class="card"><h2>Flow accounts <small>Power Automate</small></h2>
        <div class="toolbar"><input type="text" id="wf-flow" value="${esc(list(cfg.settings.flowAccounts).join(', '))}" placeholder="e.g. flow@example.com" style="min-width:320px" ${dis}><button class="btn sm" data-action="saveFlowAccounts" ${dis}>Save</button></div>
        <p class="hint">The accounts the approval flow writes its result files under. Only results stamped with one of them count.</p></div>` : ''}
    </div></div>`;
}
// per stage: the people holding a role granted for the request, and whether they may decide it now (core checkDecide:
// pinned approval mode, sent to the flow, closed, then the rules)
function whoCould(wf, it) {
  const def = defAt(cfg, wf, it.defVersion) || workflowOf(cfg, wf), now = new Date().toISOString();
  return def.stages.map(st => {
    const ppl = peopleWithRoles(cfg, approverRoles(cfg, wf, st.id, it, it.defVersion)).sort(byName);
    return `<div class="note"><b>${esc(st.name || st.id)}</b> <span class="muted small">needs ${requiredOf(cfg, wf, st.id, it.defVersion)} · definition v${it.defVersion}</span><div>${ppl.length ? ppl.map(p => { const r = checkDecide(cfg, it, p.id, wf, st.id, now); return `${esc(p.name)} ${r.ok ? '<span class="pill p-green">may decide</span>' : `<span class="pill p-grey">${esc(reasonText(r.reason))}</span>`}`; }).join(' &nbsp; ') : '<span class="muted small">Nobody holds a role granted for this request.</span>'}</div></div>`;
  }).join('');
}
async function saveWorkflow(wf) {
  const w = cfg.workflows[wf], def = JSON.parse(JSON.stringify(w.current));
  def.stages.forEach(st => { const el = document.getElementById('wf-req-' + st.id); if (el) st.required = Number(el.value); });
  const m = $('#wf-mode'); if (m) def.approvalMode = m.value;
  def.sod = { ...(def.sod || {}) }; SOD.forEach(([k]) => { const el = document.getElementById('wf-sod-' + k); if (el) def.sod[k] = el.checked; });
  const cmds = JSON.stringify(def) !== JSON.stringify(w.current) ? [{ ...def, type: 'workflow_upsert' }] : [];
  const fields = matchFields(wf), q = (cls, r, st, f) => document.querySelector(`.${cls}[data-role="${CSS.escape(r)}"][data-stage="${CSS.escape(st)}"]${f ? `[data-field="${CSS.escape(f)}"]` : ''}`);
  Object.values(cfg.roles).filter(r => !r.builtIn).forEach(r => {
    const grants = (r.grants || []).slice();
    w.current.stages.forEach(st => {
      const box = q('wf-g', r.id, st.id); if (!box) return;
      const old = grantOf(r, wf, st.id), i = grants.indexOf(old);
      if (!box.checked) { if (i >= 0) grants.splice(i, 1); return; }
      const match = { ...((old && old.match) || {}) };
      fields.forEach(f => { const el = q('wf-m', r.id, st.id, f); if (el) match[f] = pickMatch(el.value); });
      // a migrated grant matches items without the field (old behaviour); keep whatever the grant said; new grants have no `missing`
      const g = { workflow: wf, stage: st.id, ...(old && old.missing !== undefined ? { missing: old.missing } : {}), match };
      if (i >= 0) grants[i] = g; else grants.push(g);
    });
    if (JSON.stringify(grants) !== JSON.stringify(r.grants || [])) cmds.push({ ...legacyOf({ ...r, grants }), type: 'role_upsert' });
  });
  if (!cmds.length) { toast('Nothing changed'); return; }
  const ok = await runAll(cmds);
  refresh(); scheduleDigest();
  if (ok) toast(savedMsg('Saved'));
}

/* ---------- drawer ---------- */
function renderDrawer(key) {
  const d = $('#drawer');
  const it = view.byKey.get(key) || (key.startsWith('acct:') ? accountsList().find(a => a.key === key) : null);
  if (!it) { closeDrawer(); return; }
  ui.drawer = key;
  const person = me(), people = Object.values(cfg.people).sort((a, b) => a.name.localeCompare(b.name));
  const kv2 = pairs => `<dl class="kv">${pairs.filter(([, v]) => v !== undefined).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
  let body = '';
  if (key.startsWith('acct:')) {
    body = `<h3>${esc(it.accountName)}</h3><p class="muted small">${esc(it.platform)} · ${esc(it.spokesperson || 'no spokesperson in data')}</p>
      <h4>Rotation</h4>${it.rotation ? kv2([['Next due', fmtDate(it.rotation.due) + ' ' + bucketPill(it.rotation.bucket, it.rotation.daysLeft)], ['Last rotated', fmtDate(it.rotation.lastRotated)], ['Owner', esc(it.rotation.owner || '—')]]) : '<p class="muted small">Not in rotation data.</p>'}
      <h4>People with access (${it.holders.length})</h4>${it.holders.length ? `<table><tbody>${it.holders.map(h => `<tr class="click" data-action="open" data-key="${esc(h.key)}"><td>${esc(h.person)}</td><td>${esc(h.accessRole || '')}</td><td>${bucketPill(h.bucket, h.expiresAt ? h.daysLeft : null)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">None in access data.</p>'}
      <h4>Pending requests (${it.requests.length})</h4>${it.requests.length ? `<table><tbody>${it.requests.map(r => `<tr class="click" data-action="open" data-key="${esc(r.key)}"><td>${esc(r.requestId || '')}</td><td>${esc(r.requestType || '')}</td><td>${esc(r.requestedFor || '')}</td><td>${r.age} d</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">None.</p>'}`;
  } else {
    const k = it.kind;
    let facts;
    if (k === 'rotation') facts = [['Platform', esc(it.platform || '—')], ['Spokesperson', esc(it.spokesperson || '—')], ['Owner', esc(it.owner || '—')], ['Last rotated', fmtDate(it.lastRotated)], ['Next due', fmtDate(it.due) + ' ' + bucketPill(it.bucket, it.daysLeft) + (it.computedDue ? `<br><span class="hint">Computed: last rotation + ${rotationDays(cfg, it.platform)} days</span>` : '')], ['Source status', esc(it.status || '—')]];
    else if (k === 'request') facts = [['Request', esc(it.requestId || '—')], ['Requested on', fmtDate(it.requestedAt) + (it.age != null ? ` (${it.age} days ago)` : '')], ['Due by', fmtDate(it.dueBy)], ['Status in the source', statusPill(it.status) + (it.statusRaw ? ` <span class="muted small">“${esc(it.statusRaw)}”</span>` : '')], ['Approver in the source', esc(it.approver || '—')]];
    else facts = [['Account', esc(it.accountName)], ['Platform', esc(it.platform || '—')], ['Access role', esc(it.accessRole || '—')], ['Granted', fmtDate(it.grantedAt) + (it.grantedBy ? ' by ' + esc(it.grantedBy) : '')], ['Expires', fmtDate(it.expiresAt) + ' ' + bucketPill(it.bucket, it.expiresAt ? it.daysLeft : null)]];
    facts.push(['From', `${esc(it.sourceName)}`]);
    let decision = '';
    if (k === 'request') {
      const eligible = peopleWithRoles(cfg, it.roles);
      const fl = it.flow || {};
      const flowBlock = fl.completed
        ? `<div class="note"><b>${{ approved: 'Approved', rejected: 'Rejected' }[it.local.state] || 'Result not counted'} via Power Automate</b> · ${fmtTs(fl.completed.at)}<div class="meta">Responders signed in with Microsoft 365</div></div>`
          + (fl.completed.responses || []).map((r, i) => { const ck = (fl.completed.checked || [])[i]; return `<div class="note">${esc(r.name || r.email)} <span class="muted small">${esc(r.email || '')}</span> — <b>${esc(r.response)}</b>${r.comments ? ': ' + esc(r.comments) : ''}${ck && ck.status !== 'valid' ? ` <span class="pill p-grey">not counted · ${esc(ck.reason || ck.status)}</span>` : ''}<div class="meta">${fmtTs(r.at)}</div></div>`; }).join('')
        : fl.requested
          ? `<div class="note"><b>Sent to approvers</b> by ${esc(fl.requested.by)} · ${fmtTs(fl.requested.at)}<div class="meta">Waiting for a response in Teams/Outlook: ${esc(fl.requested.approverEmails.join(', '))}</div></div>`
          : '';
      decision = `<h4>Approval</h4>${kv2([['Approver roles', it.roles.length ? tags(it.roles.map(r => r.name)) : '<span class="pill p-red">No role matches — check Settings › Roles</span>'], ['Who can approve', eligible.length ? esc(eligible.map(p => p.name).join(', ')) : '<span class="muted">nobody yet</span>']])}
        ${flowBlock}
        ${importNote(it)}
        ${decisionEvents(key).map(e => { const p = e.payload, who = decider(e), counts = (cfg.validity[e.id] || {}).status === 'valid';
          return `<div class="note"><b>${p.decision === 'approved' ? 'Approved' : 'Rejected'}</b> by ${esc(who)}${who !== e.by ? ` <span class="muted small">(entered as ${esc(e.by)})</span>` : ''}${p.comment ? ': ' + esc(p.comment) : ''} ${pills(eventBadges(e.id))}<div class="meta">${fmtTs(e.at)}${counts ? '' : ' · not counted'}</div></div>`; }).join('')}`;
    }
    const hist = data.events.filter(e => e.payload && e.payload.itemKey === key).sort((a, b) => b.at.localeCompare(a.at));
    const ctx = k === 'request' ? reqContext(it) : [];
    const head = k === 'request'
      ? `<h3>${esc(reqTitle(it))}</h3><p class="meta">${esc(reqMeta(it))}</p><p class="state">${reqStatusPill(it)} <span class="muted small">${esc(ageText(it))}</span></p>${reqActions(it, 'drawer')}${ctx.length ? `<h4>Good to know</h4><ul class="ctx">${ctx.map(c => `<li>${c}</li>`).join('')}</ul>` : ''}<h4>Details</h4>`
      : `<h3>${esc(k === 'access' ? it.person : it.accountName)}</h3>`;
    body = k === 'rotation' ? rotationPanel(it, kv2(facts), people, hist) : `<p class="muted small">${esc(KINDS[k].single)}</p>${head}
      ${kv2(facts)}${decision}
      ${k === 'rotation' ? rcptSection(it) : ''}
      <h4>Assigned to</h4><select data-change="assign" style="width:100%"><option value="">— nobody —</option>${people.map(p => `<option value="${esc(p.id)}" ${it.assigned && it.assigned.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <h4>Notes (${it.notes.length})</h4>${it.notes.map(n => `<div class="note">${esc(n.text)}<div class="meta">${esc(n.by)} · ${fmtTs(n.at)}</div></div>`).join('') || '<p class="muted small">No notes yet.</p>'}
      <textarea id="noteText" placeholder="Add a note — e.g. 'Rotated on 12 Dec, waiting for the export to update'"></textarea>
      <div class="toolbar" style="margin-top:.4rem"><button class="btn sm" data-action="addNote">Add note</button></div>
      <h4>History</h4>${hist.length ? hist.map(e => `<div class="note">${esc(describeEvent(e))}<div class="meta">${esc(e.by)} · ${fmtTs(e.at)}</div></div>`).join('') : '<p class="muted small">No team activity on this item.</p>'}`;
  }
  d.innerHTML = `<button class="btn sm close" data-action="closeDrawer">Close</button>${body}`;
  d.dataset.key = key;
  d.classList.add('open');
  markOpenRow();
}
// the decisions recorded on an item, oldest first, each with its badges (counted or not)
const decisionEvents = key => data.events.filter(e => e.type === 'decision_recorded' && e.payload && e.payload.itemKey === key).sort((a, b) => String(a.at).localeCompare(String(b.at)));
// decisions are judged against confirmed imports only: say so when the item's latest import is not confirmed (yet)
function importNote(it) {
  const s = view.sources.find(x => x.src.id === it.sourceId), latest = s && s.latest, bs = latest ? importBadges(latest.id) : [];
  if (!latest || !bs.length || (cfg.importTrust[latest.id] || {}).status === 'verified') return '';
  return `<div class="note">The import this request comes from: ${pills(bs)}<div class="meta">Decisions are judged only against confirmed imports.</div></div>`;
}
function closeDrawer() { ui.drawer = null; ui.rcpt = null; ui.cycle = null; ui.send = null; $('#drawer').classList.remove('open'); markOpenRow(); }

/* ---------- modal ---------- */
let modalResolve = null;
function openModal(html) { $('#modal').innerHTML = html; $('#overlay').classList.add('open'); }
function closeModal(v) { $('#overlay').classList.remove('open'); $('#modal').innerHTML = ''; if (modalResolve) { const r = modalResolve; modalResolve = null; r(v); } }
function confirmModal(title, text, ok) {
  return new Promise(res => { modalResolve = res; openModal(`<h3>${esc(title)}</h3><p>${text}</p><div class="actions"><button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="modalYes">${esc(ok || 'OK')}</button></div>`); });
}

/* =========================================================================
   Import wizard
   ========================================================================= */
let wiz = null;
async function startImport(file) {
  try {
    const parsed = await parseFile(file);
    const sheetIdx = parsed.sheets.reduce((bi, s, i, a) => s.rows.length > a[bi].rows.length ? i : bi, 0);
    wiz = { file, parsed, sheetIdx, headerRow: guessHeaderRow(parsed.sheets[sheetIdx].rows), sourceId: '', newName: '', kind: 'rotation', mapping: {}, rowFilter: [], dateFormat: 'auto', statusMap: {} };
    wizSetup(true);
    renderWizard();
  } catch (e) { toast('Cannot read file: ' + e.message); }
}
const wizRows = () => wiz.parsed.sheets[wiz.sheetIdx].rows;
const wizHeaders = () => (wizRows()[wiz.headerRow] || []).map((h, i) => String(h).trim() || `Column ${i + 1}`);
function wizSetup(autoSource) {
  const headers = wizHeaders();
  if (autoSource) {
    const hs = new Set(headers);
    const match = Object.values(cfg.sources).find(s => Object.values(s.mapping || {}).every(c => hs.has(c)) && Object.keys(s.mapping || {}).length);
    wiz.sourceId = match ? match.id : '';
    if (!match) wiz.newName = wiz.file.name.replace(/\.[^.]+$/, '').replace(/[_-]?\d{4}[-_.]?\d{2}[-_.]?\d{2}.*/, '').replace(/[_-]+/g, ' ').trim() || 'New source';
  }
  const src = cfg.sources[wiz.sourceId];
  if (src) { wiz.kind = src.kind; wiz.mapping = { ...src.mapping }; wiz.rowFilter = (src.rowFilter || []).map(c => ({ ...c })); wiz.dateFormat = src.dateFormat || 'auto'; wiz.statusMap = { ...(src.statusMap || {}) }; }
  else { wiz.mapping = suggestMapping(wiz.kind, headers); wiz.rowFilter = []; wiz.statusMap = {}; }
}
function wizNormalize() {
  const headers = wizHeaders(), idx = {};
  headers.forEach((h, i) => idx[h] = i);
  const fields = KINDS[wiz.kind].fields;
  const out = [], warn = { badDate: 0, noEmail: 0, missing: 0, filtered: 0, filterMissing: [], filterNoValue: 0 };
  const flt = applyRowFilter(wiz.rowFilter, headers, wizRows().slice(wiz.headerRow + 1));
  warn.filtered = flt.dropped; warn.filterMissing = flt.missing; warn.filterNoValue = flt.noValue || 0;
  for (const row of flt.kept) {
    const r = {};
    for (const [key, , type] of fields) {
      const col = wiz.mapping[key];
      if (!col || idx[col] === undefined) continue;
      const raw = row[idx[col]] == null ? '' : String(row[idx[col]]).trim();
      if (type === 'date') { const d = parseDate(raw, wiz.dateFormat); if (raw && !d) warn.badDate++; if (d) r[key] = d; }
      else if (type === 'status') { r.statusRaw = raw; r.status = wiz.statusMap[raw] || defaultStatus(raw); }
      else if (raw) r[key] = raw;
    }
    const ok = REQUIRED[wiz.kind].every(group => group.some(f => r[f]));
    if (!ok) { warn.missing++; continue; }
    if (wiz.kind === 'recipient' && !EMAIL_RE.test(r.email || '')) warn.noEmail++;
    out.push(r);
  }
  return { records: out, warn };
}
function wizBlocked() {
  const missing = REQUIRED[wiz.kind].some(g => !g.some(f => wiz.mapping[f]));
  const n = wizNormalize();
  return missing || n.warn.filterMissing.length > 0 || n.warn.filterNoValue > 0 || !n.records.length || (!cfg.sources[wiz.sourceId] && !wiz.newName.trim());
}
function renderWizard() {
  const rows = wizRows(), headers = wizHeaders(), sheets = wiz.parsed.sheets;
  const src = cfg.sources[wiz.sourceId];
  const fields = KINDS[wiz.kind].fields;
  const statusCol = fields.find(f => f[2] === 'status') && wiz.mapping.status;
  const rawStatuses = statusCol ? [...new Set(rows.slice(wiz.headerRow + 1).map(r => String(r[headers.indexOf(statusCol)] ?? '').trim()))].filter(Boolean).slice(0, 25) : [];
  const { records, warn } = wizNormalize();
  const req = REQUIRED[wiz.kind].map(g => g.map(f => fields.find(x => x[0] === f)[1]).join(' or ')).join(', ');
  const missingReq = REQUIRED[wiz.kind].filter(g => !g.some(f => wiz.mapping[f]));
  const prevCols = fields.filter(f => wiz.mapping[f[0]]);
  openModal(`<h3>Import “${esc(wiz.file.name)}”</h3>
    <p class="small muted">${esc(wiz.parsed.format)} · ${rows.length} rows found${sheets.length > 1 ? ' · ' + sheets.length + ' sheets' : ''}</p>
    ${sheets[wiz.sheetIdx].omitted ? `<div class="banner warn"><b>This export is incomplete.</b> The file says: “${esc(sheets[wiz.sheetIdx].omitted)}” Filter the report to your team, export again and import that file.</div>` : ''}
    ${sheets[wiz.sheetIdx].filters ? `<p class="small muted" data-export-filters>Filters set in the report: ${esc(sheets[wiz.sheetIdx].filters.replace(/^[^:\n]*:\s*/, '').split(/\r?\n/).filter(x => x.trim()).join(' · '))}</p>` : ''}
    <div class="step"><div class="t">1 · Where is the data?</div><div class="form">
      ${sheets.length > 1 ? `<label>Sheet</label><select data-wiz="sheetIdx">${sheets.map((s, i) => `<option value="${i}" ${i === wiz.sheetIdx ? 'selected' : ''}>${esc(s.name)} (${s.rows.length} rows)</option>`).join('')}</select>` : ''}
      <label>Header row</label><div><select data-wiz="headerRow">${rows.slice(0, 15).map((r, i) => `<option value="${i}" ${i === wiz.headerRow ? 'selected' : ''}>Row ${i + 1}: ${esc(r.filter(Boolean).slice(0, 5).join(' · ').slice(0, 90))}</option>`).join('')}</select><div class="hint">Some exports put a title above the column names.</div></div>
    </div></div>
    <div class="step"><div class="t">2 · Which source tool is this?</div><div class="form">
      <label>Source</label><select data-wiz="sourceId"><option value="">New source…</option>${Object.values(cfg.sources).map(s => `<option value="${esc(s.id)}" ${s.id === wiz.sourceId ? 'selected' : ''}>${esc(s.name)} (${esc(KINDS[s.kind].label)})</option>`).join('')}</select>
      ${src ? '' : `<label>Name</label><input type="text" data-wiz="newName" value="${esc(wiz.newName)}" placeholder="e.g. Credential vault export">
      <label>It contains</label><select data-wiz="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === wiz.kind ? 'selected' : ''}>${v.label} — ${{ rotation: 'when credentials must be rotated', request: 'access requests waiting for approval', access: 'who has access to which account', recipient: 'who gets the rotation reminder for which account', directory: 'personnel numbers with name and e-mail, once a month from the HR export' }[k]}</option>`).join('')}</select>`}
    </div>${src ? '<p class="hint" style="margin-top:.3rem">Columns matched a saved source. Its mapping is pre-filled.</p>' : ''}</div>
    <div class="step"><div class="t">3 · Map the columns <span style="text-transform:none;letter-spacing:0;font-weight:400">— required: ${esc(req)}</span></div><div class="form">
      ${fields.map(([key, label, type]) => `<label>${esc(label)}${type === 'date' ? ' <span class="hint">date</span>' : ''}</label><select data-map="${key}"><option value="">— not in this export —</option>${headers.map(h => `<option ${wiz.mapping[key] === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`).join('')}
      <label>Date format</label><select data-wiz="dateFormat">${[['auto', 'Detect automatically'], ['dmy', 'Day first (31.12.2026 or 31/12/2026)'], ['mdy', 'Month first (12/31/2026)'], ['excel', 'Excel serial numbers']].map(([v, l]) => `<option value="${v}" ${wiz.dateFormat === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div></div>
    <div class="step"><div class="t">4 · Keep only rows where…</div><div class="form">
      ${wiz.rowFilter.map((c, i) => `<label>${i ? 'and' : 'Where'}</label><div class="toolbar"><select data-rf="column" data-i="${i}">${(headers.includes(c.column) ? headers : [...headers, c.column]).map(h => `<option ${h === c.column ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select><select data-rf="op" data-i="${i}">${FILTER_OPS.map(o => `<option value="${o}" ${o === c.op ? 'selected' : ''}>${{ equals: 'equals', not: 'is not', prefix: 'starts with', contains: 'contains', 'is-true': 'is yes / true', 'is-false': 'is no / false / empty' }[o]}</option>`).join('')}</select>${c.op === 'is-true' || c.op === 'is-false' ? '' : `<input type="text" data-rf="value" data-i="${i}" value="${esc(c.value || '')}" placeholder="value">`}<button class="btn sm" data-action="rfRemove" data-i="${i}">Remove</button></div>`).join('')}
      <label></label><div><button class="btn sm" data-action="rfAdd">Add condition</button><div class="hint">${wiz.rowFilter.length ? 'All conditions must hold.' : 'No condition: every row is kept. A global export covers all teams; add a condition to keep only yours.'}</div></div>
    </div>${warn.filterMissing.map(c => `<div class="banner warn">${c ? `Filter column ‹${esc(c)}› is not in this export` : 'A filter condition has no column: pick one or remove it'}</div>`).join('')}${warn.filterNoValue ? '<div class="banner warn">A filter condition has no value: enter one or remove it</div>' : ''}</div>
    ${rawStatuses.length ? `<div class="step"><div class="t">5 · What do the status values mean?</div><div class="form">${rawStatuses.map(rs => `<label>“${esc(rs)}”</label><select data-status="${esc(rs)}">${Object.entries(STATUS_LABEL).map(([k, l]) => `<option value="${k}" ${(wiz.statusMap[rs] || defaultStatus(rs)) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`).join('')}</div></div>` : ''}
    <div class="step"><div class="t">Preview — saved exactly like this</div>
      ${missingReq.length ? `<div class="banner warn">Map the required fields: ${esc(missingReq.map(g => g.map(f => fields.find(x => x[0] === f)[1]).join(' or ')).join(', '))}.</div>` : `
      <p class="small">${records.length} records will be imported.${wiz.rowFilter.length && !warn.filterMissing.length && !warn.filterNoValue ? ` ${records.length + warn.missing} rows kept, ${warn.filtered} filtered out.` : ''}${warn.missing ? ` ${warn.missing} rows skipped (required fields empty).` : ''}${warn.noEmail ? ` ${warn.noEmail} rows without an e-mail address: used only if the person names a recipient group.` : ''}${warn.badDate ? ` <b>${warn.badDate} dates could not be read</b> — check the date format.` : ''}</p>
      <div class="scroll"><table><thead><tr>${prevCols.map(f => `<th>${esc(f[1])}</th>`).join('')}</tr></thead><tbody>${records.slice(0, 6).map(r => `<tr>${prevCols.map(f => `<td>${f[2] === 'date' ? fmtDate(r[f[0]]) : f[2] === 'status' ? statusPill(r.status) : esc(r[f[0]] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`}
    </div>
    <div class="actions"><button class="btn" data-action="wizCancel">Cancel</button><button class="btn primary" data-action="wizCommit" ${wizBlocked() ? 'disabled' : ''}>Import ${records.length} records</button></div>`);
}
async function commitImport() {
  const { records } = wizNormalize();
  const headers = wizHeaders();
  let src = cfg.sources[wiz.sourceId];
  const mapping = Object.fromEntries(Object.entries(wiz.mapping).filter(([, v]) => v));
  const statusMap = {};
  document.querySelectorAll('[data-status]').forEach(s => { statusMap[s.dataset.status] = s.value; });
  const rowFilter = wiz.rowFilter.map(c => (c.op === 'is-true' || c.op === 'is-false') ? { column: c.column, op: c.op } : { column: c.column, op: c.op, value: c.value || '' });
  const next = { id: src ? src.id : slug(wiz.newName) + '-' + uid().slice(0, 4), name: src ? src.name : wiz.newName.trim(), kind: wiz.kind, headers, mapping, rowFilter, dateFormat: wiz.dateFormat, statusMap: { ...(src && src.statusMap || {}), ...statusMap }, staleAfterDays: src ? src.staleAfterDays : ({ recipient: 365, directory: 45 }[wiz.kind]) };
  const changed = !src || JSON.stringify([src.mapping, src.rowFilter || [], src.dateFormat, src.statusMap, src.headers]) !== JSON.stringify([next.mapping, next.rowFilter, next.dateFormat, next.statusMap, next.headers]);
  const r = await run({ type: 'import', source: changed ? next : undefined, snapshot: { sourceId: next.id, sourceName: next.name, kind: next.kind, fileName: wiz.file.name, rowCount: records.length, records } });
  if (r.error) return;
  closeModal(); wiz = null;
  toast(`Imported ${records.length} records into ${next.name}`);
}

/* =========================================================================
   Person / role editors, settings, config backup
   ========================================================================= */
function editPerson(id) {
  const p = cfg.people[id] || { id: 'p-' + uid(), name: '', email: '', roles: [] };
  const roles = Object.values(cfg.roles).sort((a, b) => a.name.localeCompare(b.name));
  openModal(`<h3>${id ? 'Edit person' : 'Add person'}</h3><div class="form">
    <label for="pe-n">Name</label><input id="pe-n" type="text" value="${esc(p.name)}">
    <label for="pe-e">Email</label><div><input id="pe-e" type="email" value="${esc(p.email || '')}" style="width:100%"><div class="hint">Required for anyone holding a role: decisions and admin rights are matched to the sign-in by this address. Also used for the reminder emails.</div></div>
    <label>Roles</label><div>${roles.map(r => `<label class="chk"><input type="checkbox" class="pe-r" value="${esc(r.id)}" ${(p.roles || []).includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('') || '<span class="muted small">No roles defined.</span>'}</div>
  </div><div class="actions">${id ? '<button class="btn" data-action="removePerson" data-id="' + esc(id) + '" style="margin-right:auto">Remove</button>' : ''}<button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="savePerson" data-id="${esc(p.id)}">Save</button></div>`);
}
function editRole(id) {
  const r = cfg.roles[id] || { id: 'r-' + uid(), name: '', description: '', grants: [] };
  const g = grantOf(r, AA, 'decide'), mv = f => (g ? matchText((g.match || {})[f]) : id ? '' : '*');
  const others = (r.grants || []).filter(x => x !== g).length;
  const known = [...new Set(view.requests.map(x => x.requestType).filter(Boolean))].sort();
  openModal(`<h3>${id ? 'Edit role' : 'Add role'}</h3><div class="form">
    <label for="ro-n">Name</label><input id="ro-n" type="text" value="${esc(r.name)}">
    <label for="ro-d">Description</label><input id="ro-d" type="text" value="${esc(r.description || '')}">
    <label for="ro-t">May approve request types</label><div><input id="ro-t" type="text" style="width:100%" value="${esc(mv('requestType'))}"><div class="hint">Comma-separated, * = all.${known.length ? ' Types in your data: ' + esc(known.join(', ')) : ''}</div></div>
    <label for="ro-p">For platforms</label><div><input id="ro-p" type="text" style="width:100%" value="${esc(mv('platform'))}"><div class="hint">Comma-separated, * = all.${others ? ` This role has ${others} more grant(s) for other workflows or stages; they are kept (Settings › Workflows).` : ''}</div></div>
  </div><div class="actions">${id ? '<button class="btn" data-action="removeRole" data-id="' + esc(id) + '" style="margin-right:auto">Remove</button>' : ''}<button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="saveRole" data-id="${esc(r.id)}">Save</button></div>`);
}
async function saveSettings() {
  const s = cfg.settings, changes = [];
  let badTest = false;
  document.querySelectorAll('[data-setting]').forEach(el => {
    const k = el.dataset.setting;
    let v = el.value;
    if (k === 'approvalMode') v = el.value;
    else if (k === 'platformRotationDays') { v = {}; el.value.split(',').forEach(pair => { const [a, b] = pair.split('='); if (a && b && +b > 0) v[norm(a)] = +b; }); }
    else if (k === 'reminderTeamMailbox') v = String(v).trim();
    else if (k === 'reminderRecipients') v = v === 'person' ? 'person' : 'team';
    else if (k === 'reminderRule') v = ['modifier', 'owner', 'both'].includes(v) ? v : 'off';
    else if (k === 'reminderTestRecipient') { v = String(v).trim(); if (v && !EMAIL_RE.test(v)) { badTest = true; return; } }
    else if (k === 'reminderEscalation' || k === 'reminderSendNow') v = v === 'on' ? 'on' : 'off';
    else if (k === 'reminderHeadOfTeam') { v = String(v).trim(); if (list(v).some(x => !EMAIL_RE.test(x))) { badTest = true; return; } }
    else if (k === 'baselineDaysToDecision') { if (String(v).trim() === '') v = null; else { v = Number(v); if (!(v >= 0)) return; } }
    else { v = Number(v); if (!(v > 0)) return; }
    const cur = k === 'approvalMode' ? approvalModeOf(cfg, AA) : k === 'requiredApprovals' ? requiredOf(cfg, AA, 'decide') : s[k];
    if (JSON.stringify(v) !== JSON.stringify(cur)) changes.push([k, v]);
  });
  if (badTest) return toast('Enter one valid e-mail address, or leave it empty');
  const ok = await runAll(changes.map(([key, value]) => ({ type: 'settings_set', key, value })));
  refresh(); scheduleDigest();
  if (!ok) return;
  toast(changes.length ? savedMsg(`Saved ${changes.length} change(s)`) : 'Nothing changed');
}
function exportConfig() {
  const c = cfg;
  download(`access-approvals-config-${isoDate(new Date())}.json`, JSON.stringify({ app: 'access-approvals', exportedAt: new Date().toISOString(), settings: c.settings, roles: Object.values(c.roles).filter(r => !r.builtIn), people: Object.values(c.people), sources: Object.values(c.sources), aliases: Object.values(c.aliases) }, null, 2), 'application/json');
}
async function importConfig(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'access-approvals') throw new Error('Not an Access Approvals configuration file');
    const ok = await confirmModal('Load configuration?', `This adds or updates ${(j.roles || []).length} roles, ${(j.people || []).length} people, ${(j.sources || []).length} sources and ${(j.aliases || []).length} aliases, and sets the rules. Nothing is deleted.`, 'Load');
    if (!ok) return;
    const commands = [
      ...Object.entries(j.settings || {}).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(cfg.settings[k])).map(([key, value]) => ({ type: 'settings_set', key, value })),
      ...(j.roles || []).filter(r => r.id !== 'admin' && r.id !== 'importer').map(r => ({ ...r, type: 'role_upsert' })),  // the built-in roles are never written
      ...(j.people || []).map(p => ({ ...p, type: 'person_upsert' })),
      ...(j.sources || []).map(s => ({ ...s, type: 'source_upsert' })),
      ...(j.aliases || []).map(a => ({ ...a, type: 'alias_set' }))
    ];
    const done = await runAll(commands);
    refresh(); scheduleDigest();
    if (done) toast(savedMsg('Configuration loaded'));
  } catch (e) { toast('Cannot load: ' + e.message); }
}
function exportCSV(tab) {
  let rows;
  if (tab === 'home' || tab === 'report') rows = rotationCSV(tab);
  else if (tab === 'rotations') rows = [['Account', 'Platform', 'Safe', 'Spokesperson', 'Owner', 'Last rotated', 'Next due', 'Days left', 'Status', 'Last reminded', 'Assigned', 'Source'], ...view.rotations.map(i => [i.accountName, i.platform, i.safe, i.spokesperson, i.owner, i.lastRotated, i.due, i.daysLeft, BUCKET[i.bucket][0], lastRemindedOf(i).slice(0, 10), i.assigned ? i.assigned.name : '', i.sourceName])];
  else if (tab === 'requests') rows = [['Request', 'Account', 'Platform', 'Type', 'Requested for', 'Requested by', 'Requested on', 'Age (days)', 'Source status', 'Approver roles', 'Recorded here', 'Assigned', 'Source'], ...view.requests.map(i => [i.requestId, i.accountName, i.platform, i.requestType, i.requestedFor, i.requestedBy, i.requestedAt, i.age, STATUS_LABEL[i.status], i.roles.map(r => r.name).join('; '), i.local.state, i.assigned ? i.assigned.name : '', i.sourceName])];
  else if (tab === 'access') rows = [['Person', 'Account', 'Platform', 'Access role', 'Granted', 'Expires', 'Days left', 'Source'], ...view.access.map(i => [i.person, i.accountName, i.platform, i.accessRole, i.grantedAt, i.expiresAt, i.daysLeft, i.sourceName])];
  else rows = [['When', 'Who', 'What', 'Sign-in'], ...activityRows().map(r => [r.at, r.by, r.text, badgeText(r.badges)])];
  download(`access-approvals-${tab}-${isoDate(new Date())}.xlsx`, toXLSX(rows, { home: 'Overview', report: 'Audit report' }[tab] || tab), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/* =========================================================================
   Connecting a store
   ========================================================================= */
let pollTimer = null;
async function useStore(s) {
  store = s; data.events = []; data.imports = []; data.stamps = {}; data.flowLog = null; lastDigest = null; closeDrawer();
  const n = await store.loadNew();
  data.events.push(...n.events); data.imports.push(...n.imports); Object.assign(data.stamps, n.stamps);
  if (n.flowLog) data.flowLog = n.flowLog;
  ui.tab = 'home'; ui.rejecting = null; ui.pending = null;
  // the demo has no sign-in: start as the persona with the most to decide
  if (store.identity === 'demo') { derive(); if (!me()) { const best = Object.values(cfg.people).map(p => [openRequests().filter(r => mayDecide(r, p)).length, p]).sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name))[0]; if (best) localStorage.setItem('aa_me', best[1].id); } }
  derive(); if (view.rotations.length && hasKind('request') && homeQueue(me()).length) ui.tab = 'approvals';
  refresh(); scheduleDigest();  // a freshly opened tool writes a current digest
  clearInterval(pollTimer);
  if (store.shared) pollTimer = setInterval(poll, 15000);
}
async function poll() {
  if (!store || !store.shared) return;
  try {
    const n = await store.loadNew();
    const info = document.getElementById('syncInfo');
    if (info) info.textContent = 'synced ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const ns = Object.keys(n.stamps || {}).length;
    if (n.flowLog) data.flowLog = n.flowLog;
    if (n.events.length || n.imports.length || ns || n.flowLog) {
      data.events.push(...n.events); data.imports.push(...n.imports); Object.assign(data.stamps, n.stamps);
      if (!$('#overlay').classList.contains('open')) refresh(); else derive();  // an open dialog is not re-rendered
      // in folder mode an import or decision counts only once its stamp arrives: the digest follows every change
      scheduleDigest();
      if (n.events.length || n.imports.length) toast(`${n.events.length + n.imports.length} update(s) from the team`);
    }
  } catch (e) {
    const info = document.getElementById('syncInfo');
    if (info) info.textContent = store.mode === 'lists' ? (e.status === 401 || e.status === 403 ? 'signed out of SharePoint — reload the page' : 'SharePoint not reachable — retrying') : 'folder not readable — reconnect';
  }
}
// `quiet`: opening the remembered folder when the page starts — only if the browser still holds the permission and
// the folder is a workspace; anything that needs a question waits for a click on the landing page.
async function openFolder(handle, quiet) {
  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && quiet) return;
  if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') { toast('Permission to edit the folder was not granted'); return; }
  const fsStore = new FolderStore(handle);
  const ws = await fsStore.readWorkspace();
  if (!ws && quiet) return;
  // only a folder without any event file is new: an unreadable workspace.json (not synced yet) must not re-initialise
  const fresh = !ws && !(await fsStore.hasEvents());
  if (!ws) {
    const ok = await confirmModal('Set up this folder?', `“${esc(handle.name)}” is not an Access Approvals workspace yet. The tool will create any missing subfolders (<code>events</code>, <code>imports</code>, <code>stamps</code>, <code>state</code>) and a file <code>workspace.json</code>. Existing files are not touched. Shared folder: the site owner creates these folders, the identity stamp flow and <code>stamps/_bootstrap.json</code> first (power-automate/identity-stamp-flow.md, <i>Setup order</i>).`, 'Set up folder');
    if (!ok) return;
    await fsStore.initWorkspace();
  }
  fsStore.wsId = ((ws || await fsStore.readWorkspace()) || {}).createdAt || '';
  try { await kv.set('dir', handle); } catch {}
  await useStore(fsStore);
  // the first events of a new workspace: a marker and the default roles. In folder mode they grant nothing and count
  // only if the signer is listed in stamps/_bootstrap.json (spec 5.5, R4/R8); the first admins come from that file
  if (fresh) { await runAll([{ type: 'workspace_initialized' }, ...DEFAULT_ROLES.map(r => ({ ...r, type: 'role_upsert' }))], { setup: true }); refresh(); }
  await ensureSignInCheck(); refresh();
  if (!Object.keys(cfg.people).length) { ui.tab = 'settings'; refresh(); toast('Add your team first — give yourself Admin and Importer'); }
}

function spConnectModal() {
  const site = localStorage.getItem('aa_site') || spSiteGuess();
  openModal(`<h3>Connect to SharePoint lists</h3>
    <p class="small">The address of the SharePoint site that should hold the lists, e.g. <code>https://contoso.sharepoint.com/sites/social</code>. It must be the site this page is opened from.</p>
    <div class="form"><label for="sp-url">Site address</label><input id="sp-url" value="${esc(site)}" placeholder="https://….sharepoint.com/sites/…" style="min-width:340px"></div>
    <div class="actions"><button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="spGo">Connect</button></div>`);
}
async function openLists(site) {
  if (!/^(https:\/\/[^/]+|http:\/\/localhost[:/])/i.test(site)) { toast('Enter the full site address, starting with https://'); return; }
  const ls = new ListStore(site);
  let plan;
  try { plan = await ls.connect(); }
  catch (e) {
    const cross = !location.origin || new URL(site).origin !== location.origin;
    await confirmModal('Cannot reach the lists', cross
      ? `The browser blocked the connection: this page runs at <code>${esc(location.origin || location.protocol)}</code>, the site at <code>${esc(new URL(site).origin)}</code>. Lists only work when SharePoint itself serves this page. Use the shared folder instead.`
      : `SharePoint answered: ${esc(e.message)}. Check the site address and that you can edit this site.`, 'OK');
    return;
  }
  if (plan.length) {
    const what = plan.map(p => p.list ? `<li>create list <code>${SP_LISTS[p.key].title}</code></li>` : `<li>add ${p.fields.length} column(s) to <code>${SP_LISTS[p.key].title}</code></li>`).join('');
    const ok = await confirmModal('Set up the lists?', `“${esc(ls.label)}” is not fully set up for Access Approvals yet. The tool will:<ul>${what}</ul>Existing lists and items are not touched. You need permission to manage lists on this site.`, 'Set up lists');
    if (!ok) return;
    try { await ls.provision(plan); } catch (e) { toast('Setup failed — ' + e.message); return; }
  }
  localStorage.setItem('aa_site', ls.site);
  const fresh = plan.some(p => p.key === 'events' && p.list);
  await useStore(ls);
  if (fresh) { await runAll([{ type: 'workspace_initialized' }, ...DEFAULT_ROLES.map(r => ({ ...r, type: 'role_upsert' }))], { setup: true }); refresh(); }
  if (!Object.keys(cfg.people).length) { ui.tab = 'settings'; refresh(); toast('Add your team first — give yourself Admin and Importer'); }
}

/* =========================================================================
   Events
   ========================================================================= */
document.addEventListener('click', async e => {
  const a = e.target.closest('[data-action]');
  if (ui.navMore && !(a && a.dataset.action === 'moreNav')) { ui.navMore = false; if (!a || a.dataset.action !== 'tab') renderNav(); }
  if (!a) { if (e.target.id === 'overlay') closeModal(false); return; }
  const act = a.dataset.action;
  try {
    switch (act) {
      case 'tab': await flushPending(); ui.tab = a.dataset.tab; ui.rejecting = null; ui.navMore = false; ui.more = false; closeDrawer(); refresh(); window.scrollTo(0, 0); break;
      case 'moreNav': ui.navMore = !ui.navMore; renderNav(); break;
      case 'preset': (ui.f[a.dataset.tab] = ui.f[a.dataset.tab] || {})[a.dataset.k] = a.dataset.v; closeDrawer(); renderView(); break;
      case 'clearFilter': (ui.f[a.dataset.tab] || {})[a.dataset.k] = ''; renderView(); break;
      case 'resetFilters': ui.f[a.dataset.tab] = { view: 'all' }; renderView(); break;
      case 'moreFilters': ui.more = !ui.more; renderFbar(); break;
      case 'openCycle': ui.cycle = { key: a.dataset.key, i: +a.dataset.cycle }; renderDrawer(a.dataset.key); break;
      case 'otherCycle': ui.cycle = { key: a.dataset.key, i: +a.dataset.i }; renderDrawer(a.dataset.key); break;
      case 'tlOpen': ui.tlOpen = a.dataset.k; renderDrawer(ui.drawer); break;
      case 'flowTests': localStorage.setItem('aa_flow_tests', showFlowTests() ? '0' : '1'); refresh(); break;
      case 'exportRecord': exportRecord(); break;
      case 'sendNow': openSend(); break;
      case 'sendCancel': ui.send = null; renderDrawer(ui.drawer); break;
      case 'sendGo': await sendGo(); break;
      case 'sendPickto': case 'sendPickcc': { const w = act.slice(8), h = ui.send['pk' + w].hits[+a.dataset.i]; if (h) sendAdd(w, h); break; }
      case 'sendRemove': sendRemove(a.dataset.w, a.dataset.k); break;
      case 'bulkSend': await bulkSend(); break;
      case 'bulkClear': ui.sel = new Set(); renderView(); break;
      case 'goto': {
        await flushPending();
        ui.tab = a.dataset.tab; ui.f[ui.tab] = {};
        const pr = a.dataset.preset || '';
        if (pr.startsWith('b:')) ui.f[ui.tab].b = pr.slice(2);
        closeDrawer(); refresh(); window.scrollTo(0, 0); break;
      }
      case 'open': ui.cycle = null; ui.send = null; renderDrawer(a.dataset.key); break;
      case 'closeDrawer': closeDrawer(); break;
      case 'rcptPick': { const h = ui.rcpt.hits[+a.dataset.i]; if (h) await rcptAdd(h); break; }
      case 'rcptRemove': await rcptSave(rcptCurrent().filter(x => (a.dataset.group ? x.group !== a.dataset.group : x.email !== a.dataset.email))); break;
      case 'grpPick': { const h = ui.grp.hits[+a.dataset.i]; if (h) grpAdd(h); break; }
      case 'grpRemove': ui.grp.members = ui.grp.members.filter(m => m.email !== a.dataset.email); grpDraw(); break;
      case 'editGroup': editGroup(a.dataset.id); break;
      case 'saveGroup': await saveGroup(); break;
      case 'removeGroup': if (!(await run({ type: 'group_remove', id: a.dataset.id })).error) toast('Group removed'); break;
      case 'rcptReset': { const it = view.byKey.get(ui.drawer); if (it && !(await run({ type: 'recipients_reset', accountKey: it.accountKey })).error) toast('Back to the list'); break; }
      case 'demo': await useStore(new DemoStore()); break;
      case 'connect': { const h = await window.showDirectoryPicker({ id: 'access-approvals', mode: 'readwrite' }); await openFolder(h); break; }
      case 'reconnect': { const h = await kv.get('dir'); if (h) await openFolder(h); break; }
      case 'spConnect': spConnectModal(); break;
      case 'spGo': { const u = $('#sp-url').value.trim(); closeModal(); await openLists(u); break; }
      case 'spReconnect': { const u = localStorage.getItem('aa_site'); if (u) await openLists(u); break; }
      case 'leave': await flushPending(); store = null; clearInterval(pollTimer); closeDrawer(); renderHeader(); $('#nav').innerHTML = ''; renderView(); checkRemembered(); break;
      case 'csv': exportCSV(a.dataset.tab); break;
      case 'addNote': {
        const t = $('#noteText').value.trim();
        if (!t) { toast('Write a note first'); break; }
        if (!(await run({ type: 'comment', itemKey: ui.drawer, text: t })).error) toast('Note added'); break;
      }
      case 'decide': {
        const decision = a.dataset.decision;
        let comment = '';
        if (decision === 'rejected') {   // a rejection needs its reason; an approval is one click
          const box = a.closest('.acts').querySelector('textarea');
          comment = box ? box.value.trim() : '';
          if (!comment) { toast('Say why you reject it first'); if (box) box.focus(); break; }
        }
        await flushPending();
        startDecision(a.dataset.key, decision, comment); break;
      }
      case 'undoDecision': if (ui.pending) { clearTimeout(ui.pending.timer); ui.pending = null; refresh(); toast('Taken back — nothing was saved'); } break;
      case 'rejectStart': { ui.rejecting = a.dataset.key + '@' + a.dataset.where; refresh(); const box = document.getElementById('rej-' + a.dataset.where); if (box) box.focus(); break; }
      case 'rejectCancel': ui.rejecting = null; refresh(); break;
      case 'sendApproval': {
        if ((await run({ type: 'send_to_flow', itemKey: a.dataset.key })).error) break;
        toast(store.mode === 'demo' ? 'Demo: nothing is sent' : 'Sent — Power Automate picks it up within a few minutes');
        break;
      }
      case 'palette': openPalette(); break;
      case 'palGo': await palGo(+a.dataset.i); break;
      case 'editPerson': editPerson(a.dataset.id); break;
      case 'savePerson': {
        const name = $('#pe-n').value.trim();
        if (!name) { toast('Name is required'); break; }
        const roles = [...document.querySelectorAll('.pe-r:checked')].map(x => x.value), email = $('#pe-e').value.trim();
        if (roles.length && !email) { toast('Add an e-mail address: anyone holding a role needs one'); break; }
        closeModal(); await run({ type: 'person_upsert', id: a.dataset.id, name, email, roles });
        // no sign-in known (yet): the first person added is taken as "You are", as a preview
        if (!me() && !signedInEmail()) { localStorage.setItem('aa_me', a.dataset.id); refresh(); }
        break;
      }
      case 'removePerson': closeModal(); await run({ type: 'person_remove', id: a.dataset.id }); break;
      case 'editRole': editRole(a.dataset.id); break;
      case 'saveRole': {
        const name = $('#ro-n').value.trim();
        if (!name) { toast('Name is required'); break; }
        // the Access Approvals grant is edited here; every other grant of the role is kept as it is
        const old = cfg.roles[a.dataset.id], rt = $('#ro-t').value.trim(), pl = $('#ro-p').value.trim();
        const grants = ((old && old.grants) || []).slice(), g0 = old ? grantOf(old, AA, 'decide') : null, i = grants.indexOf(g0);
        if (rt || pl || !old || g0) {
          if (!rt || !pl) { toast('Enter * for all, or at least one value'); break; }
          const g = { workflow: AA, stage: 'decide', ...(g0 && g0.missing !== undefined ? { missing: g0.missing } : {}), match: { ...((g0 && g0.match) || {}), requestType: pickMatch(rt || '*'), platform: pickMatch(pl || '*') } };
          if (i >= 0) grants[i] = g; else grants.push(g);
        }
        const r = legacyOf({ ...(old || {}), id: a.dataset.id, name, description: $('#ro-d').value.trim(), grants });
        closeModal(); await run({ ...r, type: 'role_upsert' }); break;
      }
      case 'removeRole': closeModal(); await run({ type: 'role_remove', id: a.dataset.id }); break;
      case 'saveSettings': await saveSettings(); break;
      case 'settingsTab': ui.settingsSub = a.dataset.sub; renderView(); break;
      case 'pickWorkflow': ui.wf = a.dataset.wf; ui.who = ''; renderView(); break;
      case 'saveWorkflow': await saveWorkflow(a.dataset.wf); break;
      case 'saveFlowAccounts': {
        const v = list($('#wf-flow').value).map(x => x.toLowerCase());
        if (JSON.stringify(v) === JSON.stringify(list(cfg.settings.flowAccounts))) { toast('Nothing changed'); break; }
        if (!(await run({ type: 'settings_set', key: 'flowAccounts', value: v })).error) toast(savedMsg('Flow accounts saved'));
        break;
      }
      case 'addAlias': {
        const al = $('#al-a').value.trim(), ca = $('#al-c').value.trim();
        if (!al || !ca) { toast('Enter both names'); break; }
        await run({ type: 'alias_set', alias: al, canonical: ca }); break;
      }
      case 'removeAlias': await run({ type: 'alias_remove', alias: a.dataset.alias }); break;
      case 'removeSource': {
        const s = cfg.sources[a.dataset.id];
        if (await confirmModal('Remove source?', `“${esc(s.name)}” and its data disappear from the views. Import files stay in the folder, so this can be undone by importing again.`, 'Remove')) await run({ type: 'source_remove', id: s.id });
        break;
      }
      case 'exportConfig': exportConfig(); break;
      case 'rfAdd': wiz.rowFilter.push({ column: wizHeaders()[0] || '', op: 'equals', value: '' }); renderWizard(); break;
      case 'rfRemove': wiz.rowFilter.splice(+a.dataset.i, 1); renderWizard(); break;
      case 'wizCancel': closeModal(); wiz = null; break;
      case 'wizCommit': if (!wizBlocked()) await commitImport(); break;
      case 'modalYes': closeModal(true); break;
      case 'modalNo': closeModal(false); break;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    console.error(err); toast('Error: ' + (err && err.message || err));
  }
});
document.addEventListener('click', e => {
  const th = e.target.closest('th[data-sort]');
  if (!th) return;
  const [tab, k] = th.dataset.sort.split(':');
  const s = ui.sort[tab];
  ui.sort[tab] = s && s.k === k ? { k, d: -s.d } : { k, d: 1 };
  renderView();
});
document.addEventListener('input', e => {
  const pk = PICKERS[e.target.id];
  if (pk) { pk.st().q = e.target.value; pk.st().hl = 0; $(pk.box).innerHTML = rcptSuggestHTML(pk); return; }
  if (ui.grp && e.target.id === 'gr-n') ui.grp.name = e.target.value;
  const f = e.target.dataset.filter;
  if (e.target.id === 'pal-q') { pal.sel = 0; renderPalette(); return; }
  if (f) { const [tab, k] = f.split(':'); (ui.f[tab] = ui.f[tab] || {})[k] = e.target.value; renderView(); return; }
  if (wiz && e.target.dataset.rf === 'value') { wiz.rowFilter[+e.target.dataset.i].value = e.target.value; const b = document.querySelector('[data-action="wizCommit"]'); if (b) b.disabled = wizBlocked(); return; }
  if (wiz && e.target.dataset.wiz === 'newName') { wiz.newName = e.target.value; const b = document.querySelector('[data-action="wizCommit"]'); if (b) b.disabled = wizBlocked(); }
});
document.addEventListener('keydown', async e => {
  const pk = PICKERS[e.target.id]; if (!pk) return;
  const st = pk.st(), hits = st.hits, move = d => { e.preventDefault(); if (hits.length) { st.hl = (st.hl + d + hits.length) % hits.length; $(pk.box).innerHTML = rcptSuggestHTML(pk); } };
  if (e.key === 'ArrowDown') move(1);
  else if (e.key === 'ArrowUp') move(-1);
  else if (e.key === 'Enter') { e.preventDefault(); if (hits[st.hl]) await pk.add(hits[st.hl]); }
  else if (e.key === 'Escape') { st.q = ''; e.target.value = ''; $(pk.box).innerHTML = ''; }
  else if (e.key === 'Backspace' && !e.target.value && !e.repeat) await pk.last();
});
document.addEventListener('change', async e => {
  const t = e.target, ch = t.dataset.change;
  if (ch === 'me') { if (t.value) localStorage.setItem('aa_me', t.value); else localStorage.removeItem('aa_me'); refresh(); return; }
  if (ch === 'who') { ui.who = t.value; renderView(); return; }
  if (ch === 'showAll') { ui.showAll = t.checked; renderView(); return; }
  if (ch === 'sel') { ui.sel = ui.sel || new Set(); if (t.checked) ui.sel.add(t.dataset.key); else ui.sel.delete(t.dataset.key); renderView(); return; }
  if (ch === 'selAll') { ui.sel = new Set(t.checked ? overviewRows().filter(i => i.due).map(i => i.key) : []); renderView(); return; }
  if (ch === 'assign') { if (!(await run({ type: 'assign', itemKey: ui.drawer, personId: t.value })).error) toast('Assignment saved'); return; }
  if (t.dataset.filter) return;
  if (t.id === 'fileIn' && t.files[0]) { startImport(t.files[0]); t.value = ''; return; }
  if (t.id === 'cfgIn' && t.files[0]) { importConfig(t.files[0]); t.value = ''; return; }
  if (wiz && t.dataset.rf) { wiz.rowFilter[+t.dataset.i][t.dataset.rf] = t.value; renderWizard(); return; }
  if (wiz && t.dataset.wiz) {
    const k = t.dataset.wiz;
    if (k === 'newName') { wiz.newName = t.value; return; } // already handled on input; re-rendering here would swallow the next click
    if (k === 'sheetIdx') { wiz.sheetIdx = +t.value; wiz.headerRow = guessHeaderRow(wizRows()); wizSetup(true); }
    else if (k === 'headerRow') { wiz.headerRow = +t.value; wizSetup(false); }
    else if (k === 'sourceId') { wiz.sourceId = t.value; wizSetup(false); }
    else if (k === 'kind') { wiz.kind = t.value; wiz.mapping = suggestMapping(wiz.kind, wizHeaders()); }
    else if (k === 'dateFormat') wiz.dateFormat = t.value;
    else if (k === 'newName') wiz.newName = t.value;
    renderWizard(); return;
  }
  if (wiz && t.dataset.map) { wiz.mapping[t.dataset.map] = t.value; renderWizard(); return; }
  if (wiz && t.dataset.status) { wiz.statusMap[t.dataset.status] = t.value; renderWizard(); return; }
});
['dragover', 'dragenter'].forEach(ev => document.addEventListener(ev, e => {
  e.preventDefault();
  const d = $('#drop'); if (d) d.classList.toggle('over', !!(e.target.closest && e.target.closest('#drop')));
}));
document.addEventListener('dragleave', e => { if (!e.relatedTarget) { const d = $('#drop'); if (d) d.classList.remove('over'); } });
document.addEventListener('drop', e => {
  e.preventDefault();
  const d = $('#drop'); if (d) d.classList.remove('over');
  if (!store) { toast('Open the demo or connect a folder first'); return; }
  if ($('#overlay').classList.contains('open')) return;
  if (e.dataTransfer.files[0]) startImport(e.dataTransfer.files[0]);
});
document.addEventListener('keydown', e => {
  const palOpen = $('#palette').classList.contains('open');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (palOpen) closePalette(); else if (!$('#overlay').classList.contains('open')) openPalette(); return; }
  if (palOpen) {
    if (e.key === 'Escape') closePalette();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = pal.items.length; if (n) { pal.sel = (pal.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; renderPalette(); const li = document.querySelector('#pal-list li.sel'); if (li) li.scrollIntoView({ block: 'nearest' }); } }
    else if (e.key === 'Enter') { e.preventDefault(); palGo(pal.sel); }
    return;
  }
  if (e.key === 'Escape') { if ($('#overlay').classList.contains('open')) { closeModal(false); wiz = null; } else if (ui.rejecting) { ui.rejecting = null; refresh(); } else if (ui.send) { ui.send = null; renderDrawer(ui.drawer); } else closeDrawer(); }
  // with a record open, the arrow keys walk through the list behind it
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && ui.drawer && !$('#overlay').classList.contains('open') && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && stepRecord(e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
});
document.addEventListener('click', e => { if (e.target.id === 'palette') closePalette(); });

async function checkRemembered(auto) {
  const site = localStorage.getItem('aa_site'), sb = document.getElementById('btnSpReconnect');
  if (site && sb) { sb.style.display = ''; sb.textContent = `Reconnect ${site.replace(/^https:\/\//, '')}`; }
  if (typeof window.showDirectoryPicker !== 'function') return;
  try {
    const h = await kv.get('dir');
    if (!h) return;
    if (auto) { await openFolder(h, true); if (store) return; }
    const b = document.getElementById('btnReconnect'), c = document.getElementById('btnConnect');
    if (b) { b.style.display = ''; b.textContent = `Open “${h.name}”`; }
    if (c) { c.classList.remove('primary'); c.textContent = 'Another folder…'; }
  } catch {}
}


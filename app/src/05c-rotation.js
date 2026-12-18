/* =========================================================================
   Password rotation first (use case 1): overview, audit report, set-up, and the record of an account in the panel.
   Everything here reads what the tool already holds: the imports of the rotation sources and the send log.
   ========================================================================= */
const viewMemo = new WeakMap();
const memo = (k, fn) => { let m = viewMemo.get(view); if (!m) viewMemo.set(view, m = {}); return k in m ? m[k] : (m[k] = fn()); };
const rotHist = () => memo('hist', () => rotationHistory(cfg, view));
const remNow = () => memo('rr', () => rotationReminders(cfg, view, new Date()));
const cyclesOf = it => rotHist().get(it.key) || [];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// "7 Dec", with the year when it is not this year; wd: "Mon 14 Dec"
const fmtDay = (s, wd) => { if (!s) return '—'; const d = toDate(s); return (wd ? WEEKDAYS[d.getDay()] + ' ' : '') + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); };
// an address of the send log as a name, where the tool knows one
const mailNames = () => memo('names', () => { const m = new Map(); pickerPeople(cfg, view).forEach(p => { if (p.email) m.set(normEmail(p.email), p.name || p.email); }); escalationSettings(cfg).headOfTeam.forEach(e => { if (!m.has(e)) m.set(e, 'Head of team'); }); list(cfg.settings.reminderTeamMailbox).forEach(e => m.set(normEmail(e), 'Team mailbox')); return m; });
const mailName = e => mailNames().get(normEmail(e)) || flowAdminName(e) || e;
// the Access Admins of an account as the reminder flow found them (state/access-admins.json); null when the flow wrote no list
const flowAdmins = it => (flowInfo.admins ? flowInfo.admins[it.key] || [] : null);
const flowAdminName = e => { const n = normEmail(e); for (const l of Object.values(flowInfo.admins || {})) { const x = l.find(a => a.email === n); if (x && x.name) return x.name; } return ''; };
const adminText = it => { const a = flowAdmins(it); return a ? (a.length ? a.map(x => x.name || x.email).join(', ') : 'no Access Admin: the team mailbox') : null; };
const sentTo = r => `to ${esc(r.to.map(mailName).join(', ') || '—')}${r.cc.length ? ' · copy ' + esc(r.cc.map(mailName).join(', ')) : ''}`;
// the person who answers for the account (what per-person mode resolves to), and who the next mail goes to
const respOf = it => { const f = adminText(it); if (f != null) return f; const r = resolveRecipients(cfg, view, it); return r.to.length ? r.to.map(p => p.name || p.email).join(', ') : 'Team mailbox'; };
// the people a reminder goes to, one by one: for the filter "Reminder to"
const recipientsOf = it => { const f = flowAdmins(it); if (f) return f.length ? f.map(x => x.email) : ['team']; const r = resolveRecipients(cfg, view, it); return r.to.length ? r.to.map(p => normEmail(p.email || p.name)) : ['team']; };
const recipientLabel = e => (e === 'team' ? 'Team mailbox (no Access Admin)' : mailName(e) === e ? e : `${mailName(e)} (${e})`);
// the reminder flows from the exports folder write to the Access Admins of the entitlements export, which the tool does not hold
const byExportFlows = () => !!(flowInfo.runs || (showFlowTests() && flowInfo.tests));
// the last run of the reminder flow, from its send log (a run that sent nothing leaves no trace there)
const flowLastRun = () => { const at = [flowInfo.last, showFlowTests() ? flowInfo.lastTest : null].filter(Boolean).sort().pop(); return at ? ` Last run of the reminder flow that sent mail: ${fmtDay(at.slice(0, 10))}, ${at.slice(11, 16)} UTC.` : ''; };
const flowStagesText = () => { const w = [...(flowInfo.stages || FLOW_STAGES)].sort((x, y) => y - x).map(n => (n % 7 ? plural(n, 'day') : plural(n / 7, 'week'))); return w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] : w.join(''); };
const remindedWho = it => (byExportFlows() ? 'the Access Admins' : remNow().mode === 'person' && resolveRecipients(cfg, view, it).to.length ? respOf(it) : 'the team mailbox');
const nextOf = it => (byExportFlows() ? flowNextReminder(flowInfo, it, cyclesOf(it), new Date()) : nextReminder(cfg, it, cyclesOf(it), new Date(), remNow().freshUntil));
// escalation: the highest level a due date reached, and the level the next run would have
const levelOfCycle = cy => (cy ? cy.escalations.reduce((m, e) => Math.max(m, e.level), 1) : 1);
const hasManager = it => resolveRecipients(cfg, view, it).to.some(p => !!lineManagerOf(view, p.email));
const nextLevel = (it, nx) => escalationLevel(cfg, daysBetween(it.due, nx.date), hasManager(it));
const nextText = (it, nx) => {
  const c = cyclesOf(it), had = levelOfCycle(c[c.length - 1]), lv = nextLevel(it, nx);
  if (nx.label) return `${nx.label} to ${remindedWho(it)}`;
  return `${nx.first ? 'first reminder' : 'reminder ' + nx.n} to ${remindedWho(it)}` + (lv > had ? ` · level ${lv}: adds ${lv === 3 ? 'the head of team' : 'the line manager'}` : lv > 1 ? ` · level ${lv}` : '');
};
const DUE_NOW = ['overdue', 'week', 'month'];
const rotStage = it => { const c = cyclesOf(it), cy = c[c.length - 1]; return cy && cy.escalations.length ? 'esc' : cy && cy.reminders.length ? 'reminded' : DUE_NOW.includes(it.bucket) ? 'none' : ''; };
// the reminders of one due date as dots; the bar marks the due date, a ring a reminder sent by hand
function dotsOf(cy) {
  let out = '', passed = false;
  cy.reminders.forEach(r => { if (!passed && cy.due && r.day > cy.due) { out += '<i class="due" title="Due date"></i>'; passed = true; } const lv = cy.escalations.filter(e => e.day === r.day).reduce((m, e) => Math.max(m, e.level), 1); out += `<i class="${r.byHand ? 'h' : lv > 1 ? 'l' + lv : ''}" title="${esc(fmtDay(r.day) + ' · ' + r.to.map(mailName).join(', '))}"></i>`; });
  return `<span class="dots">${out}</span>`;
}

// the test runs of the reminder flows are on show (Set-up › Reminder flows): say so on every page that counts them
const flowTestBanner = () => showFlowTests() && flowInfo.tests ? `<div class="banner warn">Showing the test runs of the reminder flows as if they were sent. Nobody but the tester got these mails. <button class="btn link" data-action="flowTests">Hide test runs</button></div>` : '';

// the overview cell: up to three names, the rest as a count; every address in the tooltip
function toCell(it) {
  const a = flowAdmins(it);
  if (!a) return `<small>${esc(respOf(it))}</small>`;
  if (!a.length) return '<small class="nogo">no Access Admin · team mailbox</small>';
  const names = a.map(x => x.name || x.email);
  return `<span title="${esc(a.map(x => x.email).join('\n'))}">${esc(names.slice(0, 3).join(', '))}${names.length > 3 ? ` <small>+${names.length - 3}</small>` : ''}</span><small>${plural(a.length, 'Access Admin')}</small>`;
}
// the record: who the flow writes to, read-only (the entitlements export decides, not the tool)
function flowWhoHTML(it) {
  const a = flowAdmins(it), asOf = flowInfo.adminsAsOf;
  return `<h4>Reminder to <small>Access Admins from the entitlements export${asOf ? ', as the flow read it on ' + fmtDay(flowInfo.adminsAt || asOf) : ''}</small></h4>` +
    (a.length ? `<ul class="plain">${a.map(x => `<li>${esc(x.name || x.email)} <span class="muted small">${esc(x.email)}</span></li>`).join('')}</ul>`
      : '<p class="small nogo">No Access Admin found for this account: the team mailbox gets the reminder, and the gap mail names it.</p>') +
    `<p class="muted small">Copy: the team mailbox. To change who gets it, change the Access Admin entitlement; the flow reads it on its next run.</p>`;
}

/* ---------- the filter bar, in the top bar ---------- */
const ROT_VIEWS = { attention: i => DUE_NOW.includes(i.bucket), overdue: i => i.bucket === 'overdue', due: i => i.bucket === 'week' || i.bucket === 'month', all: () => true };
const REM_STAGES = [['none', 'Not reminded yet'], ['reminded', 'Reminded'], ['esc', 'Escalated']];
const PERIODS = [['quarter', 'This quarter'], ['last', 'Last quarter'], ['year', 'This year']];
const rotView = () => (ROT_VIEWS[fval('home', 'view')] ? fval('home', 'view') : 'attention');
// the quick search, always visible in the filter bar: every word must appear in one of the account's main fields
// (account, platform, safe, owner, spokesperson, who answers for it, the source, the due date, who was reminded)
function quickMatch(it, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const sent = cyclesOf(it).flatMap(cy => cy.reminders.flatMap(r => [...r.to, ...r.cc]));
  const hay = [it.accountName, it.platform, it.safe, it.owner, it.spokesperson, respOf(it), it.sourceName, it.due, ...sent, ...(flowAdmins(it) || []).flatMap(a => [a.email, a.name])].map(v => String(v || '').toLowerCase()).join(' | ');
  return words.every(w => hay.includes(w));
}
const overviewShown = () => ui.tab === 'home' && view.rotations.length > 0;
function overviewRows() {
  const pl = fval('home', 'platform'), sf = fval('home', 'safe'), rs = fval('home', 'resp'), rem = fval('home', 'rem');
  const q = fval('home', 'q');
  return view.rotations.filter(i => ROT_VIEWS[rotView()](i) && quickMatch(i, q) && (!pl || i.platform === pl) && (!sf || i.safe === sf) && (!rem || rotStage(i) === rem) && (!rs || recipientsOf(i).includes(rs)))
    .sort((a, b) => (a.daysLeft == null ? 1e9 : a.daysLeft) - (b.daysLeft == null ? 1e9 : b.daysLeft) || String(a.accountName).localeCompare(String(b.accountName)));
}
function renderFbar() {
  const el = $('#fbar'); if (!el) return;
  if (!store || !(overviewShown() || ui.tab === 'report')) { el.innerHTML = ''; return; }
  const tab = ui.tab, keys = tab === 'home' ? ['rem', 'platform', 'safe', 'resp'] : ['platform', 'safe'];
  const pre = (k, v, l, n) => `<button class="preset ${(tab === 'home' ? rotView() : fval('report', 'period') || 'quarter') === v ? 'on' : ''}" data-action="preset" data-tab="${tab}" data-k="${k}" data-v="${v}">${l}${n == null ? '' : `<b>${n}</b>`}</button>`;
  const text = k => (k === 'rem' ? (REM_STAGES.find(x => x[0] === fval(tab, k)) || [])[1] : fval(tab, k));
  const tagsHTML = keys.filter(k => fval(tab, k)).map(k => `<button class="ftag" data-action="clearFilter" data-tab="${tab}" data-k="${k}" title="Remove this filter">${esc(text(k))} ×</button>`).join('');
  const extra = keys.filter(k => fval(tab, k)).length, rot = view.rotations;
  const selects = [tab === 'home' ? selectFilter(tab, 'rem', 'Reminders', REM_STAGES) : '', selectFilter(tab, 'platform', 'Platform', platforms(rot)), safesOf(rot).length ? selectFilter(tab, 'safe', 'Safe', safesOf(rot)) : '',
    tab === 'home' ? selectFilter(tab, 'resp', 'Reminder to', [...new Set(rot.flatMap(recipientsOf))].map(e => [e, recipientLabel(e)]).sort((a, b) => a[1].localeCompare(b[1]))) : ''].join('');
  el.innerHTML = (tab === 'home'
    ? pre('view', 'attention', 'Needs attention', rot.filter(ROT_VIEWS.attention).length) + pre('view', 'overdue', 'Overdue', rot.filter(ROT_VIEWS.overdue).length) + pre('view', 'due', `Due within ${esc(cfg.settings.dueSoonDays)} days`, rot.filter(ROT_VIEWS.due).length) + pre('view', 'all', 'All', rot.length)
    : PERIODS.map(([v, l]) => pre('period', v, l)).join(''))
    + `<input id="qs" type="search" class="qsearch" data-filter="${tab}:q" value="${esc(fval(tab, 'q'))}" placeholder="Search account, safe, platform, person…" aria-label="Quick search" autocomplete="off">`
    + `<span class="spacer"></span>${tagsHTML}<button class="btn sm" data-action="moreFilters" aria-expanded="${!!ui.more}">Filters${extra ? ' · ' + extra : ''} ${ui.more ? '▴' : '▾'}</button>
      <button class="btn sm" data-action="csv" data-tab="${tab}">${tab === 'home' ? 'Export this view' : 'Export for audit'}</button>
      ${ui.more ? `<div class="fmore">${selects}</div>` : ''}`;
}

/* ---------- overview: where every password stands today ---------- */
function vOverview() {
  const rot = view.rotations, s = cfg.settings, over = rot.filter(ROT_VIEWS.overdue).length, due = rot.filter(ROT_VIEWS.due).length, rows = overviewRows(), rr = remNow();
  ui.rows = rows.map(i => ({ key: i.key }));
  const pick = maySendNow(), sel = ui.sel || new Set(), picked = rows.filter(i => sel.has(i.key));
  const anyEsc = escalationSettings(cfg).on || rows.some(i => levelOfCycle(cyclesOf(i)[cyclesOf(i).length - 1]) > 1);
  const title = over || due ? [over ? `${plural(over, 'password')} ${over === 1 ? 'is' : 'are'} overdue` : '', due ? `${over ? due + ' more' : plural(due, 'password')} ${due === 1 ? 'is' : 'are'} due within ${s.dueSoonDays} days` : ''].filter(Boolean).join(', ')
    : `No password is due within ${s.dueSoonDays} days`;
  const latest = view.sources.filter(x => x.src.kind === 'rotation' && x.latest).map(x => x.latest.importedAt).sort().pop();
  const today = isoDate(new Date()), run = byExportFlows() ? flowRunOnOrAfter(today, new Date()) : nextRun(cfg, new Date()), inRun = rot.filter(i => { const nx = nextOf(i); return nx && nx.date === run; });
  const staleNow = !(rr.freshUntil && rr.freshUntil >= today), heldNext = !staleNow && inRun.some(i => nextOf(i).held);
  const people = new Set(inRun.map(remindedWho));
  const auto = !inRun.length ? `<b>Runs by itself.</b> No reminder is due on ${fmtDay(run, true)}.`
    : staleNow ? `<b>On hold.</b> The reminders for ${plural(inRun.length, 'account')} wait for a fresh export.`
    : heldNext ? `<b>On hold from ${fmtDay(run, true)}.</b> By then the export is older than ${rr.maxImportAgeDays} days, so the reminders for ${plural(inRun.length, 'account')} would not go out. Import a fresh export before then.`
    : `<b>Runs by itself.</b> On ${fmtDay(run, true)} ${byExportFlows() ? 'reminders go out' : 'the weekly reminder goes out'} for ${plural(inRun.length, 'account')}, to ${byExportFlows() ? `their Access Admins (from the entitlements export). The flow runs every weekday at 08:00 and reminds ${flowStagesText()} before the due date (on a weekend the Friday before), then weekly while overdue` : rr.mode === 'person' && !(people.size === 1 && people.has('the team mailbox')) ? plural(people.size, 'recipient') : 'the team mailbox'}.`;
  const warn = flowTestBanner() + (coordinator() ? holdBanner() + shrunkImports().map(x => `<div class="banner warn">${esc(x.name)} lost ${x.removed} of ${plural(x.before, 'account')} against the import before. Check that the export was complete.</div>`).join('') : '');
  return `${warn}<h1 class="page-title">${esc(title)}</h1>
    <p class="subtitle">Where every password stands today · ${plural(rot.length, 'account')}${latest ? ' · last export ' + ago(latest) : ''}</p>
    <div class="auto ${staleNow || heldNext ? 'hold' : ''}"><span>${auto}${byExportFlows() ? flowLastRun() : cfg.reminders.length ? '' : ' No reminder is on record yet: the weekly flow has to be set up once.'}</span></div>
    <div class="tools"><span>${plural(rows.length, 'account')}${rows.length !== rot.length ? ' of ' + rot.length : ''} · click a row for its record</span>
      <span class="legend"><span><span class="dots"><i></i></span>reminder</span>${anyEsc ? '<span><span class="dots"><i class="l2"></i></span>line manager written to</span><span><span class="dots"><i class="l3"></i></span>head of team written to</span>' : ''}${pick ? '<span><span class="dots"><i class="h"></i></span>sent by hand</span>' : ''}<span><span class="dots"><i class="due"></i></span>due date</span></span></div>
    ${pick && picked.length ? `<div class="selbar"><span><b>${plural(picked.length, 'account')} selected</b></span><span><button class="btn primary sm" data-action="bulkSend">Send reminder now</button> <button class="btn sm" data-action="bulkClear">Clear</button></span></div>` : ''}
    <div class="card wide">${rows.length ? `<table class="rot"><thead><tr>${pick ? `<th class="ck"><input type="checkbox" data-change="selAll" aria-label="Select all shown" ${picked.length && picked.length === rows.filter(i => i.due).length ? 'checked' : ''}></th>` : ''}<th>Account</th><th>Password due</th><th>Reminder to</th><th>Reminders</th><th>Last reminder</th><th>Next step</th></tr></thead><tbody>
      ${rows.map(i => { const c = cyclesOf(i), cy = c[c.length - 1], r = cy ? cy.reminders : [], last = r[r.length - 1], nx = nextOf(i);
        return `<tr class="click" data-action="open" data-key="${esc(i.key)}">${pick ? `<td class="ck" data-action="noop">${i.due ? `<input type="checkbox" data-change="sel" data-key="${esc(i.key)}" aria-label="Select ${esc(i.accountName)}" ${sel.has(i.key) ? 'checked' : ''}>` : ''}</td>` : ''}
          <td data-col="account"><b>${esc(i.accountName)}</b><small>${esc([i.platform, i.safe].filter(Boolean).join(' · ') || '—')}</small></td>
          <td data-col="due">${bucketPill(i.bucket, i.daysLeft)}<small>${i.due ? 'due ' + fmtDay(i.due) : 'no date in the export'}</small></td>
          <td data-col="to">${toCell(i)}</td>
          <td data-col="reminders">${r.length ? dotsOf(cy) : ''}<small>${r.length ? r.length + (levelOfCycle(cy) > 1 ? ' · level ' + levelOfCycle(cy) : '') : DUE_NOW.includes(i.bucket) ? 'not reminded yet' : '—'}</small></td>
          <td data-col="last">${last ? fmtDay(last.day) + `<small>${sentTo(last)}</small>` : '—'}</td>
          <td data-col="next">${nx ? fmtDay(nx.date, true) + `<small>${esc(nextText(i, nx))}${nx.held ? ' · on hold without a fresh export' : ''}</small>` : '—'}</td></tr>`; }).join('')}
      </tbody></table>` : `<div class="empty">No account matches. <button class="btn link" data-action="resetFilters" data-tab="home">Show all accounts</button></div>`}</div>`;
}

/* ---------- audit report: every password that came due in a period ---------- */
function reportPeriod() {
  const p = fval('report', 'period') || 'quarter', t = new Date(), y = t.getFullYear();
  if (p === 'year') return [`${y}-01-01`, `${y}-12-31`];
  const d = new Date(y, (Math.floor(t.getMonth() / 3) - (p === 'last' ? 1 : 0)) * 3, 1);
  return [isoDate(d), isoDate(new Date(d.getFullYear(), d.getMonth() + 3, 0))];
}
function reportRows() {
  const [from, to] = reportPeriod(), pl = fval('report', 'platform'), sf = fval('report', 'safe'), q = fval('report', 'q');
  return auditRows(cfg, view, rotHist(), from, to, new Date()).map(r => ({ ...r, it: view.byKey.get(r.key) })).filter(r => r.it && quickMatch(r.it, q) && (!pl || r.it.platform === pl) && (!sf || r.it.safe === sf));
}
const resultPill = r => r.daysEarly == null ? `<span class="pill p-red">${r.daysOverdue} d overdue</span>` : r.daysEarly >= 0 ? `<span class="pill p-green">${r.daysEarly} d early</span>` : `<span class="pill p-amber">${-r.daysEarly} d late</span>`;
function vReport() {
  const [from, to] = reportPeriod(), rows = reportRows(), lead = remNow().leadDays;
  ui.rows = rows.map(r => ({ key: r.key, cycle: r.cycle }));
  const early = rows.filter(r => r.daysEarly != null && r.daysEarly >= 0).length, sent = rows.reduce((n, r) => n + r.reminders, 0);
  const judged = rows.filter(r => r.onSchedule !== null), ok = judged.filter(r => r.onSchedule).length, held = rows.filter(r => r.held).length;
  const num = (v, l) => `<div><b>${v}</b>${l}</div>`, lvCol = escalationSettings(cfg).on || rows.some(r => r.level > 1), escal = rows.filter(r => r.level > 1).length;
  return `${flowTestBanner()}<h1 class="page-title">Audit report · ${fmtDay(from)} to ${fmtDate(to)}</h1>
    <p class="subtitle">Every password that came due in this period, also the ones rotated long ago, and what was done about each. One row per due date.</p>
    <div class="nums">${num(rows.length, rows.length === 1 ? 'password came due' : 'passwords came due')}${num(early, 'rotated before the due date')}${num(sent, (sent === 1 ? 'reminder sent' : 'reminders sent') + (escal ? `, ${escal} due ${escal === 1 ? 'date' : 'dates'} escalated` : ''))}${num(`${ok} of ${judged.length}`, `reminded with the first weekly run inside ${lead} days`)}</div>
    ${rows.length - judged.length ? `<p class="subtitle">${plural(rows.length - judged.length, 'due date')} ${rows.length - judged.length === 1 ? 'is' : 'are'} not judged: the tool did not hold the account yet when its first reminder was due.</p>` : ''}
    ${held ? `<p class="subtitle">For ${plural(held, 'due date')} the reminders were held for at least one week because the export was too old.</p>` : ''}
    <div class="card wide">${rows.length ? `<table class="rot"><thead><tr><th>Account</th><th>Due</th><th>First reminder</th><th>Reminders</th>${lvCol ? '<th>Highest level</th>' : ''}<th>Rotated</th><th>Result</th></tr></thead><tbody>
      ${rows.map(r => { const cy = cyclesOf(r.it)[r.cycle];
        return `<tr class="click" data-action="openCycle" data-key="${esc(r.key)}" data-cycle="${r.cycle}">
          <td data-col="account"><b>${esc(r.it.accountName)}</b><small>${esc([r.it.platform, r.it.safe].filter(Boolean).join(' · ') || '—')}</small></td>
          <td data-col="due">${fmtDay(r.due)}</td>
          <td data-col="first">${r.firstReminder ? fmtDay(r.firstReminder) + `<small>${r.daysBefore >= 0 ? r.daysBefore + ' days before' : -r.daysBefore + ' days after the due date'}${r.held ? ' · held ' + plural(r.held, 'week') : ''}</small>` : '—'}</td>
          <td data-col="reminders">${r.reminders ? dotsOf(cy) : ''}<small>${r.reminders}</small></td>${lvCol ? `<td data-col="level">${r.level > 1 ? r.level : '—'}</td>` : ''}
          <td data-col="rotated">${r.rotatedOn ? fmtDay(r.rotatedOn) : '—'}</td><td data-col="result">${resultPill(r)}</td></tr>`; }).join('')}
      </tbody></table>` : `<div class="empty">${view.rotations.length ? 'No password came due in this period.' : 'No rotation data imported yet.'}</div>`}</div>`;
}

/* ---------- the record of an account, in the panel ---------- */
// Everything on record for one due date, oldest first: reminders, held weeks, the due date passing, notes, the rotation.
function recordEvents(it, ci) {
  const cycles = cyclesOf(it), cy = cycles[ci], ev = [], today = isoDate(new Date());
  if (!cy) return ev;
  let n = 0;
  cy.reminders.forEach(r => {
    if (r.byHand) { ev.push({ at: r.at, day: r.day, kind: 'hand', cls: 'hand', what: 'Reminder sent by hand' + (r.by ? ' (' + r.by + ')' : '') + (r.note ? ': ' + r.note : ''), to: r.to, cc: r.cc, html: `<b>Reminder sent by hand</b>${r.by ? ' by ' + esc(r.by) : ''} ${sentTo(r)}${r.note ? `<small>“${esc(r.note)}”</small>` : ''}` }); return; }
    n++; ev.push({ at: r.at, day: r.day, kind: 'reminder', n, what: 'Reminder ' + n + (r.test ? ' (test run, not sent)' : ''), to: r.to, cc: r.cc, html: `<b>Reminder ${n}</b>${r.test ? ' <span class="tag">test</span>' : ''} ${r.test ? 'would have gone ' : ''}${sentTo(r)}${r.test ? '<small>test run of the reminder flow: only the tester got this mail</small>' : ''}${n === 1 && cy.due ? `<small>${daysBetween(r.day, cy.due) >= 0 ? daysBetween(r.day, cy.due) + ' days before the due date' : 'after the due date'}</small>` : ''}` });
  });
  cy.escalations.forEach(e => ev.push({ at: e.at, day: e.day, kind: 'esc', cls: 'esc l' + e.level, what: 'Escalation level ' + e.level, to: e.to, cc: e.cc, html: `<b>Escalation · level ${e.level}</b> ${sentTo(e)}<small>${e.level === 3 ? 'head of team' : 'line manager of the responsible person'}</small>` }));
  cy.requests.forEach(q => ev.push({ at: q.at, day: q.day, kind: 'request', cls: 'hand', what: 'Reminder asked for by hand (' + q.by + '), not reported as sent yet', to: q.to, cc: q.cc, html: `<b>Reminder asked for</b> by ${esc(q.by)} ${sentTo(q)}<small>${q.test ? 'test · ' : ''}handed to Power Automate; it shows here as sent once the flow has run${q.note ? ' · “' + esc(q.note) + '”' : ''}</small>` }));
  cy.held.forEach(d => ev.push({ at: d + 'T00:00:01', day: d, kind: 'held', cls: 'late', what: 'Reminders held: the export was too old', html: '<b>Reminders held</b> this week<small>the export was too old</small>' }));
  if (cy.due && cy.due <= today && (!cy.rotatedOn || cy.rotatedOn > cy.due)) ev.push({ at: cy.due + 'T23:59:59', day: cy.due, kind: 'due', cls: 'late', what: 'Due date passed', html: '<b>Due date passed</b>' });
  (it.notes || []).filter(n => { const at = isoTime(n.at), i = cycles.findIndex(x => !x.seenAt || at < x.seenAt); return (i < 0 ? cycles.length - 1 : i) === ci; })
    .forEach(n => ev.push({ at: isoTime(n.at), day: isoTime(n.at).slice(0, 10), kind: 'note', cls: 'hand', what: 'Note by ' + n.by + ': ' + n.text, html: `<b>Note</b> by ${esc(n.by)}<small>${esc(n.text)}</small>` }));
  if (cy.rotatedOn) { const d = cy.due ? daysBetween(cy.rotatedOn, cy.due) : null; ev.push({ at: cy.rotatedOn + 'T23:59:58', day: cy.rotatedOn, kind: 'rotated', cls: 'rot', what: 'Password rotated', html: `<b>Password rotated</b>${d == null ? '' : d >= 0 ? ' · ' + d + ' days before the due date' : ' · ' + -d + ' days late'}<small>seen in the export of ${fmtDay(cy.seenAt.slice(0, 10))}</small>` }); }
  return ev.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
// long weekly runs fold into one line until opened
function timelineHTML(it, ci) {
  const ev = recordEvents(it, ci), out = [], key = it.key + '#' + ci, open = ui.tlOpen === key;
  const li = (e, when) => `<li class="${e.cls || ''}"><time>${when || fmtDay(e.day)}</time><span>${e.html}</span></li>`;
  for (let i = 0; i < ev.length; i++) {
    let j = i; while (ev[j + 1] && ev[j].kind === 'reminder' && ev[j + 1].kind === 'reminder' && ev[j].n > 1) j++;
    if (!open && ev[i].kind === 'reminder' && ev[i].n > 1 && j - i >= 2) {
      out.push(li({ html: `<b>Reminders ${ev[i].n} to ${ev[j].n}</b> ${sentTo(ev[i])}<small>every week · <button class="btn link" data-action="tlOpen" data-k="${esc(key)}">show each</button></small>` }, `${fmtDay(ev[i].day)} – ${fmtDay(ev[j].day)}`));
      i = j;
    } else out.push(li(ev[i]));
  }
  const last = cyclesOf(it).length - 1, nx = ci === last ? nextOf(it) : null;
  if (nx) out.push(`<li class="next"><time>${fmtDay(nx.date, true)}</time><span><b>Next:</b> ${esc(nextText(it, nx))}<small>${nx.held ? 'on hold unless a fresh export is imported before then' : 'unless the next export shows a new password'}</small></span></li>`);
  return out.length ? `<ul class="tl">${out.join('')}</ul>` : '<p class="muted small">Nothing on record yet.</p>';
}
function rotationPanel(it, factsHTML, people, hist) {
  const cycles = cyclesOf(it), last = cycles.length - 1, ci = ui.cycle && ui.cycle.key === it.key && ui.cycle.i >= 0 && ui.cycle.i <= last ? ui.cycle.i : last, cy = cycles[ci], isCur = ci === last;
  const nx = nextOf(it), owner = ownerName(it), other = cycles[isCur ? last - 1 : last];
  const pos = (ui.rows || []).findIndex(r => r.key === it.key && (r.cycle == null || r.cycle === ci));
  const top = !cy ? '' : isCur ? `<div class="p-next"><span>${bucketPill(it.bucket, it.daysLeft)} <span class="muted small">${it.due ? 'due ' + fmtDate(it.due) : 'no due date in the export'}</span></span>
      <span class="big">${nx ? `Next: ${fmtDay(nx.date, true)} · ${esc(nextText(it, nx))}` : 'No reminders: the export has no due date for this account'}</span>
      ${nx && nx.held ? '<span class="muted small">On hold unless a fresh export is imported before then.</span>' : ''}
      ${maySendNow() && it.due ? '<div><button class="btn primary" data-action="sendNow">Send reminder now</button></div>' : ''}</div>`
    : `<div class="p-next"><span><span class="pill p-grey">closed</span> <span class="muted small">due ${fmtDate(cy.due)} · rotated ${fmtDate(cy.rotatedOn)}</span></span>
      <span class="big">This password was rotated ${daysBetween(cy.rotatedOn, cy.due) >= 0 ? daysBetween(cy.rotatedOn, cy.due) + ' days before' : -daysBetween(cy.rotatedOn, cy.due) + ' days after'} its due date</span></div>`;
  return `<div class="p-head"><h3>${esc(it.accountName)}${it.platform ? ' · ' + esc(it.platform) : ''}</h3><p class="muted small">${esc([it.safe, owner ? 'owner ' + owner : ''].filter(Boolean).join(' · ') || KINDS.rotation.single)}</p></div>
    ${ui.send && ui.send.key === it.key ? sendSheet(it) : top}
    <div class="sec who">${flowAdmins(it) ? flowWhoHTML(it) : rcptSection(it, true)}</div>
    <div class="sec"><h4>What was done <small>${cy ? `${plural(cy.reminders.length, 'reminder')} for the password due ${fmtDay(cy.due)}` : ''}</small></h4>
      ${cy ? timelineHTML(it, ci) : '<p class="muted small">Nothing on record yet.</p>'}
      <div class="toolbar" style="justify-content:space-between;margin:.2rem 0 0">${other ? `<button class="btn link" data-action="otherCycle" data-key="${esc(it.key)}" data-i="${isCur ? last - 1 : last}">${isCur ? `Before that: password due ${fmtDay(other.due)}, rotated ${fmtDay(other.rotatedOn)}` : `Now: password due ${fmtDay(other.due)}`}</button>` : '<span></span>'}
        <button class="btn sm" data-action="exportRecord">Export this record</button></div></div>
    <div class="sec"><h4>Add to the record</h4>
      <textarea id="noteText" placeholder="Add a note — e.g. 'Rotated on 12 Dec, waiting for the export to update'"></textarea>
      <div class="toolbar" style="margin-top:.4rem"><button class="btn sm" data-action="addNote">Add note</button></div></div>
    <details class="acct-more" ${ui.acctMore ? 'open' : ''}><summary>Account details</summary>
      ${factsHTML}
      <h4>Assigned to</h4><select data-change="assign" style="width:100%"><option value="">— nobody —</option>${people.map(p => `<option value="${esc(p.id)}" ${it.assigned && it.assigned.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <h4>Team activity</h4>${hist.length ? hist.map(e => `<div class="note">${esc(describeEvent(e))}<div class="meta">${esc(e.by)} · ${fmtTs(e.at)}</div></div>`).join('') : '<p class="muted small">No team activity on this item.</p>'}
    </details>
    <p class="p-foot"><span>↑ ↓ next account · Esc close</span><span>${pos >= 0 ? `${pos + 1} of ${ui.rows.length}` : ''}</span></p>`;
}
// the row of the open record stays marked in the list behind the panel
function markOpenRow() {
  document.querySelectorAll('#view tr.cur').forEach(r => r.classList.remove('cur'));
  if (!ui.drawer) return;
  const cyc = ui.cycle && ui.cycle.key === ui.drawer ? ui.cycle.i : null;
  const row = [...document.querySelectorAll('#view tr[data-key]')].find(r => r.dataset.key === ui.drawer && (r.dataset.cycle == null || cyc == null || +r.dataset.cycle === cyc));
  if (row) { row.classList.add('cur'); row.scrollIntoView({ block: 'nearest' }); }
}
// arrow keys walk through the list while the panel is open
function stepRecord(d) {
  const rows = ui.rows || []; if (!ui.drawer || !rows.length) return false;
  const cyc = ui.cycle && ui.cycle.key === ui.drawer ? ui.cycle.i : null;
  const i = rows.findIndex(r => r.key === ui.drawer && (r.cycle == null || cyc == null || r.cycle === cyc)), n = rows[i + d];
  if (i < 0 || !n) return false;
  ui.cycle = n.cycle == null ? null : { key: n.key, i: n.cycle };
  renderDrawer(n.key);
  return true;
}
function exportRecord() {
  const it = view.byKey.get(ui.drawer); if (!it) return;
  const rows = [['Date', 'Password due', 'What', 'To', 'Copy']];
  cyclesOf(it).forEach((cy, ci) => recordEvents(it, ci).forEach(e => rows.push([e.day, cy.due || '', e.what, (e.to || []).join(', '), (e.cc || []).join(', ')])));
  download(`record-${slug(it.accountName)}-${slug(it.platform || 'account')}-${isoDate(new Date())}.xlsx`, toXLSX(rows, 'Record'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
function rotationCSV(tab) {
  if (tab === 'home') return [['Account', 'Platform', 'Safe', 'Due', 'Days left', 'Reminder to', 'Reminder to (e-mail)', 'Reminders', 'Last reminder', 'Last reminder to', 'Next step', 'Next step on'], ...overviewRows().map(i => {
    const c = cyclesOf(i), r = c.length ? c[c.length - 1].reminders : [], l = r[r.length - 1], nx = nextOf(i);
    return [i.accountName, i.platform, i.safe, i.due, i.daysLeft, respOf(i), (flowAdmins(i) || []).map(a => a.email).join(', '), r.length, l ? l.day : '', l ? l.to.join(', ') : '', nx ? nextText(i, nx) : '', nx ? nx.date : '']; })];
  return [['Account', 'Platform', 'Safe', 'Due', 'First reminder', 'Days before due', 'Reminders', 'Highest level', 'Weeks held', 'Reminded with the first weekly run', 'Rotated', 'Days early (negative: late)', 'Days overdue'], ...reportRows().map(r =>
    [r.it.accountName, r.it.platform, r.it.safe, r.due, r.firstReminder, r.daysBefore, r.reminders, r.level, r.held, r.onSchedule == null ? 'not judged' : r.onSchedule ? 'yes' : 'no', r.rotatedOn, r.daysEarly, r.daysOverdue])];
}

/* ---------- set-up: the three things that keep the reminders running ---------- */
function vSetup() {
  const rs = view.sources.filter(x => x.src.kind === 'rotation'), rr = remNow(), people = Object.values(cfg.people);
  const holds = r => people.filter(p => (p.roles || []).includes(r)).length, lastMail = cfg.reminders[cfg.reminders.length - 1];
  const step = (n, ok, title, text, btn, tab) => `<div class="sstep"><span class="n ${ok ? '' : 'todo'}">${n}</span><span><b>${title}</b><small>${text}</small></span><button class="btn sm" data-action="tab" data-tab="${tab}">${btn}</button></div>`;
  const data = rs.length ? rs.map(x => `${esc(x.src.name)} · ${x.latest ? 'last import ' + ago(x.latest.importedAt) + ' · ' + plural(x.latest.rowCount, 'account') : 'never imported'}${x.stale ? ' · needs a fresh export' : ''}`).join('<br>') : 'No password export imported yet';
  const rem = `Every Monday, from ${rr.leadDays} days before the due date · to ${rr.mode === 'person' ? 'the responsible person, team mailbox in copy' : 'the team mailbox'} · held when the export is older than ${rr.maxImportAgeDays} days`
    + (rr.test ? `<br>Test: every mail goes to ${esc(rr.testRecipient)} only` : '') + (rr.teamMailbox.length ? '' : '<br>No team mailbox set yet')
    + `<br>${lastMail ? 'Last mail on record: ' + fmtDay(isoTime(lastMail.at).slice(0, 10)) : 'No mail on record yet: the weekly flow has to be set up once'}`;
  return `<h1 class="page-title">Set-up</h1><p class="subtitle">Three things keep the reminders running. Everything else has a sensible default.</p>
    <div class="card">${step(1, rs.length > 0 && !rs.some(x => x.stale), 'Data', data, 'Import a new file', 'import')}
      ${step(2, people.length > 0, 'Team', `${plural(people.length, 'person', 'people')} · ${holds(ADMIN_ROLE)} may change the set-up · ${holds(IMPORTER_ROLE)} may import`, 'Edit team', 'settings')}
      ${step(3, rr.teamMailbox.length > 0 && !rr.test && !!lastMail, 'Reminders', rem, 'Change', 'settings')}</div>
    ${flowCard()}
    <p class="subtitle"><button class="btn link" data-action="tab" data-tab="settings">Expert settings</button> · thresholds, aliases, recipient lists and groups, workflows, backup</p>`;
}
// The reminder flows that read the exports folder write their own send log to state/ (core/flowlog.js): what the tool read from it.
function flowCard() {
  const f = flowInfo, when = at => fmtDay(at.slice(0, 10)) + ' ' + at.slice(11, 16) + ' UTC';
  if (!store || store.mode !== 'folder') return '';
  if (!f.runs && !f.tests) return `<div class="card"><h2>Reminder flows from the exports folder</h2><p class="muted small">No send log in the folder state/ yet. The flows write it after their first mail (power-automate/ERINNERUNGEN-AUS-EXPORTEN.md).</p></div>`;
  const lines = [
    f.runs ? `Live: ${plural(f.runs, 'run')}, the last on ${when(f.last)}` : 'Live: no run yet',
    f.tests ? `Test: ${plural(f.tests, 'run')}, the last on ${when(f.lastTest)}` : 'Test: no run'
  ];
  if (f.reminders) lines.push(`${plural(f.reminders, 'mail')} shown in the overview, the records and the audit report`);
  const miss = f.unmatched.length ? `<p class="small">${plural(f.unmatched.length, 'account')} of the send log ${f.unmatched.length === 1 ? 'is' : 'are'} not in the imported password export, so the tool cannot show ${f.unmatched.length === 1 ? 'it' : 'them'}: ${esc(f.unmatched.slice(0, 8).join(', '))}${f.unmatched.length > 8 ? ' …' : ''}. Import the same CyberArk export the flow read.</p>` : '';
  const toggle = f.tests ? `<label class="small" style="display:flex;gap:.4rem;align-items:center;margin-top:.5rem"><input type="checkbox" data-action="flowTests" ${showFlowTests() ? 'checked' : ''}> Show the test runs as if they were sent (this browser only; the tester got the mails, nobody else)</label>` : '';
  return `<div class="card"><h2>Reminder flows from the exports folder</h2><p class="small">${lines.map(esc).join('<br>')}</p>${miss}${toggle}</div>`;
}
// remember whether the account details were open (toggle does not bubble: capture)
document.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('acct-more')) ui.acctMore = e.target.open; }, true);

/* ---------- a reminder by hand: admins and Importers, once the team switched it on ---------- */
const maySendNow = () => cfg.settings.reminderSendNow === 'on' && (demoMode() ? coordinator() : canConfigure() || canImport());
const mailEntry = e => ({ name: mailName(e), email: normEmail(e) });
const entryKey = x => (x.group ? 'g:' + x.group : x.email);
// groups become their members; one address once
const entryMails = es => [...new Set(es.flatMap(x => (x.group ? ((cfg.groups[x.group] || {}).members || []).map(m => m.email) : [x.email])).map(normEmail).filter(Boolean))];
// who a reminder sent now would go to: the responsible people (else the team mailbox), with the copies of today's level
function sendDefaults(it) {
  const r = resolveRecipients(cfg, view, it), e = escalationSettings(cfg), team = list(cfg.settings.reminderTeamMailbox).map(normEmail).filter(x => EMAIL_RE.test(x)).map(mailEntry);
  const to = r.to.length ? r.to.map(p => ({ name: p.name || p.email, email: normEmail(p.email) })) : team;
  const lv = escalationLevel(cfg, -it.daysLeft, hasManager(it)), cc = [...(r.to.length ? team : []), ...r.cc.map(p => ({ name: p.name || p.email, email: normEmail(p.email) }))];
  if (lv >= 2) r.to.forEach(p => { const m = lineManagerOf(view, p.email); if (m) cc.push(m); });
  if (lv >= 3) e.headOfTeam.forEach(x => cc.push(mailEntry(x)));
  const seen = new Set(to.map(x => x.email));
  return { to, cc: cc.filter(x => x.email && !seen.has(x.email) && seen.add(x.email)) };
}
const sendPicker = w => ({ st: () => ui.send['pk' + w], box: `#send-${w}-suggest`, groups: true, act: 'sendPick' + w, chosen: () => rcptChosen(ui.send[w]),
  add: async e => sendAdd(w, e), last: async () => { if (ui.send && ui.send[w].length) { ui.send[w].pop(); keepNote(); renderDrawer(ui.drawer); focusSend(w); } } });
PICKERS['send-to'] = sendPicker('to'); PICKERS['send-cc'] = sendPicker('cc');
const focusSend = w => { const el = document.getElementById('send-' + w); if (el) el.focus(); };
function openSend() {
  const it = view.byKey.get(ui.drawer); if (!it) return;
  ui.send = { key: it.key, ...sendDefaults(it), note: '', pkto: { q: '', hl: 0, hits: [] }, pkcc: { q: '', hl: 0, hits: [] } };
  ui.cycle = null; renderDrawer(it.key); focusSend('to');
}
function sendAdd(w, e) {
  const x = e.group ? { group: e.group } : { name: e.name || e.email, email: normEmail(e.email) };
  if (!ui.send[w].some(y => entryKey(y) === entryKey(x))) ui.send[w].push(x);
  ui.send['pk' + w] = { q: '', hl: 0, hits: [] }; keepNote(); renderDrawer(ui.drawer); focusSend(w);
}
function sendRemove(w, k) { ui.send[w] = ui.send[w].filter(x => entryKey(x) !== k); keepNote(); renderDrawer(ui.drawer); }
const keepNote = () => { const n = document.getElementById('sendNote'); if (n && ui.send) ui.send.note = n.value; };
function sendSheet(it) {
  const x = (w, e) => `<span class="x" title="Remove" data-action="sendRemove" data-w="${w}" data-k="${esc(entryKey(e))}">×</span>`;
  const chipOf = (w, e) => { const g = e.group ? cfg.groups[e.group] : null; return `<span class="chip ${e.group ? 'grp' : ''}">${e.group ? '👥 ' + esc(g ? g.name + ' · ' + g.members.length : e.group) : avatar(e) + esc(e.name || e.email)}${x(w, e)}</span>`; };
  const row = (w, label, hint) => `<div class="row2"><span>${label}</span><div class="field">${ui.send[w].map(e => chipOf(w, e)).join('')}
      <input id="send-${w}" type="text" value="${esc(ui.send['pk' + w].q)}" placeholder="${hint}" autocomplete="off"><div id="send-${w}-suggest">${rcptSuggestHTML(PICKERS['send-' + w])}</div></div></div>`;
  const test = String(cfg.settings.reminderTestRecipient || '').trim();
  return `<div class="p-next send"><span class="big">Send a reminder now</span>
      ${row('to', 'To', 'Add a name, group or e-mail')}${row('cc', 'Copy', 'Add someone in copy')}
      <input class="note-in" id="sendNote" type="text" maxlength="500" placeholder="Add a line of your own (optional)" value="${esc(ui.send.note)}">
      <span class="muted small">They get the account, its due date and ${it.daysLeft < 0 ? -it.daysLeft + ' days overdue' : it.daysLeft + ' days left'}. The weekly reminders carry on as before.${test ? ` Test is on: the mail goes to ${esc(test)} only.` : ''}</span>
      <div class="toolbar" style="margin:0"><button class="btn primary" data-action="sendGo" ${ui.send.to.length ? '' : 'disabled'}>Send now</button><button class="btn" data-action="sendCancel">Cancel</button></div></div>`;
}
// In the demo nothing leaves the browser: the flow's send report is added at once, so the record shows the whole loop.
function demoSent(ev) {
  if (!demoMode()) return;
  const p = ev.payload;
  data.events.push({ id: uid(), type: 'reminder_sent', at: new Date(Date.now() + 1000).toISOString(), by: 'Power Automate', payload: { kind: p.test ? 'test' : 'manual', group: null, to: p.to, cc: p.cc, itemKeys: p.itemKeys, requestEventId: ev.id } });
}
async function sendGo() {
  keepNote();
  const r = await run({ type: 'remind_now', itemKey: ui.send.key, to: entryMails(ui.send.to), cc: entryMails(ui.send.cc), note: ui.send.note }, { silent: true });
  if (r.error) return;
  r.events.forEach(demoSent); ui.send = null; refresh(); scheduleDigest();
  toast(demoMode() ? 'Demo: the reminder is on the record, no mail was sent.' : 'Handed to Power Automate. The mail leaves within a few minutes and shows on the record once it is sent.');
}
async function bulkSend() {
  const items = overviewRows().filter(i => (ui.sel || new Set()).has(i.key) && i.due), plan = items.map(i => ({ i, d: sendDefaults(i) })), none = plan.filter(x => !x.d.to.length);
  if (!items.length) return;
  if (none.length) return toast(`${plural(none.length, 'account')} ${none.length === 1 ? 'has' : 'have'} nobody to write to: set a team mailbox or a recipient first`);
  const lines = plan.slice(0, 8).map(x => `<li><b>${esc(x.i.accountName)}${x.i.platform ? ' · ' + esc(x.i.platform) : ''}</b><span>${esc(x.d.to.map(y => y.name).join(', '))}</span></li>`).join('');
  if (!(await confirmModal(`Send a reminder for ${plural(items.length, 'account')}?`, `Each account goes to its own people, with the copies of its current level.<ul class="sendlist">${lines}</ul>${plan.length > 8 ? `<p class="muted small">and ${plan.length - 8} more</p>` : ''}`, 'Send now'))) return;
  let sent = 0;
  for (const x of plan) { const r = await run({ type: 'remind_now', itemKey: x.i.key, to: entryMails(x.d.to), cc: entryMails(x.d.cc), note: '' }, { silent: true }); if (r.error) break; r.events.forEach(demoSent); sent++; }
  ui.sel = new Set(); refresh(); scheduleDigest();
  if (sent) toast(demoMode() ? `Demo: ${plural(sent, 'reminder')} on the record, no mail was sent.` : `${plural(sent, 'reminder')} handed to Power Automate. They leave within a few minutes.`);
}

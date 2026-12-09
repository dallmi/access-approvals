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
const localPill = l => l.state === 'none' ? ''
  : l.state === 'approved' ? `<span class="pill p-green">${l.via === 'flow' ? 'Approved · Power Automate' : 'Approved here'}</span>`
  : l.state === 'rejected' ? `<span class="pill p-red">${l.via === 'flow' ? 'Rejected · Power Automate' : 'Rejected here'}</span>`
  : l.state === 'sent' ? '<span class="pill p-blue">Sent to approvers</span>'
  : `<span class="pill p-bronze">${l.approvals}/${l.need} approvals</span>`;
const flowMode = () => approvalModeOf(cfg, 'access-approvals') === 'flow';
const UNCOUNTED_LABEL = { pending: 'awaiting confirmation', invalid: 'invalid', tampered: 'changed after creation' };
const tags = arr => arr.map(x => `<span class="tag">${esc(x)}</span>`).join('');

function refresh() {
  derive();
  renderHeader(); renderNav(); renderView();
  if (ui.drawer) renderDrawer(ui.drawer);
}
function renderHeader() {
  const h = $('#hdr');
  if (!store) { h.innerHTML = ''; return; }
  const people = Object.values(cfg.people).sort((a, b) => a.name.localeCompare(b.name));
  const cur = me();
  h.innerHTML = `
    <span class="mode ${store.mode}">${store.mode === 'demo' ? 'Demo — nothing is saved' : (store.mode === 'lists' ? 'SharePoint lists: ' : 'Shared folder: ') + esc(store.label)}</span>
    ${store.shared ? `<span class="muted" id="syncInfo">synced ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>` : ''}
    <label class="muted">You are
      <select data-change="me" ${people.length ? '' : 'disabled'}>
        <option value="">${people.length ? '— choose —' : 'add people in Settings'}</option>
        ${people.map(p => `<option value="${esc(p.id)}" ${cur && cur.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label>
    <button class="btn sm" data-action="leave">${store.mode === 'demo' ? 'Leave demo' : store.mode === 'lists' ? 'Disconnect' : 'Switch folder'}</button>`;
}
const TABS = [['overview', 'Overview'], ['rotations', 'Rotations'], ['requests', 'Approvals'], ['access', 'Access'], ['accounts', 'Accounts'], ['import', 'Import'], ['activity', 'Activity'], ['settings', 'Settings']];
function renderNav() {
  const n = $('#nav');
  if (!store) { n.innerHTML = ''; return; }
  const v = view, s = cfg.settings;
  const counts = {
    rotations: [v.rotations.filter(r => r.bucket === 'overdue' || r.bucket === 'week').length, true],
    requests: [v.requests.filter(r => r.status === 'pending').length, v.requests.some(r => r.status === 'pending' && r.age >= s.oldRequestDays)],
    access: [v.access.filter(a => a.bucket === 'expired' || a.bucket === 'week').length, true],
    import: [v.sources.filter(x => x.stale).length, true]
  };
  n.innerHTML = TABS.map(([id, label]) => {
    const c = counts[id];
    return `<button class="${ui.tab === id ? 'active' : ''}" data-action="tab" data-tab="${id}">${label}${c && c[0] ? `<span class="count ${c[1] ? 'hot' : ''}">${c[0]}</span>` : ''}</button>`;
  }).join('');
}
function renderView() {
  const el = $('#view');
  const act = document.activeElement, actId = act && act.id, pos = act && act.selectionStart;
  if (!store) { el.innerHTML = landingHTML(); return; }
  const fn = { overview: vOverview, rotations: vRotations, requests: vRequests, access: vAccess, accounts: vAccounts, import: vImport, activity: vActivity, settings: vSettings }[ui.tab];
  el.innerHTML = (store.mode === 'demo' ? '<div class="banner demo">Demo mode with invented data. Explore freely: changes stay in this browser tab and vanish on reload.</div>' : '') + fn();
  if (actId) { const n = document.getElementById(actId); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } }
}

/* ---------- landing ---------- */
function landingHTML() {
  const fs = typeof window.showDirectoryPicker === 'function', sp = !!spSiteGuess();
  return `<div class="landing">
    <div><div class="page-title">Access Approvals</div><p class="subtitle">Upcoming credential rotations, open access approvals and expiring access for spokesperson accounts — in one place. The tool stores no passwords.</p></div>
    <div class="card"><h2>Shared folder <small>recommended for the team</small></h2>
      <div class="opt"><p class="small">Pick the SharePoint folder that is synced to this computer with OneDrive. Everyone who syncs the same folder sees the same data. ${fs ? '' : '<br><b>Not available in this browser. Use Edge or Chrome.</b>'}</p>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:flex-end">
        <button class="btn" data-action="reconnect" id="btnReconnect" style="display:none">Reconnect</button>
        <button class="btn primary" data-action="connect" ${fs ? '' : 'disabled'}>Connect folder…</button></div></div></div>
    <div class="card"><h2>SharePoint lists <small>only when this page is opened from SharePoint</small></h2>
      <div class="opt"><p class="small">Stores everything in three lists on a SharePoint site (<code>AA_Events</code>, <code>AA_Imports</code>, <code>AA_State</code>). Works only if SharePoint itself serves this page — the diagnostic (Section 2) tells you. ${sp ? '' : '<br><b>This page is opened from your disk, so the browser will block the connection.</b>'}</p>
      <div style="display:flex;gap:.5rem;flex-wrap:wrap;justify-content:flex-end">
        <button class="btn" data-action="spReconnect" id="btnSpReconnect" style="display:none">Reconnect</button>
        <button class="btn ${sp ? 'primary' : ''}" data-action="spConnect">Connect to lists…</button></div></div></div>
    <div class="card"><h2>Demo <small>invented data, nothing is saved</small></h2>
      <div class="opt"><p class="small">See how the tool works with example accounts, requests and roles.</p><button class="btn" data-action="demo">Open demo</button></div></div>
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
  return `<div class="scroll"><table><thead><tr>${cols.map(c => `<th ${c.nosort ? '' : `data-sort="${tab}:${c.k}"`} class="${c.num ? 'num' : ''}">${esc(c.l)}${s && s.k === c.k ? `<span class="arr">${s.d > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('')}</tr></thead>
    <tbody>${items.map(i => `<tr class="click" data-action="open" data-key="${esc(i.key)}">${cols.map(c => `<td class="${c.num ? 'num' : ''}">${c.r ? c.r(i) : esc(i[c.k] == null || i[c.k] === '' ? '—' : i[c.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const assignedCell = i => i.assigned ? esc(i.assigned.name) : '<span class="muted">—</span>';
const notesCell = i => i.notes.length ? `<span class="tag">${i.notes.length} note${i.notes.length > 1 ? 's' : ''}</span>` : '';

/* ---------- overview ---------- */
function vOverview() {
  const v = view, s = cfg.settings, person = me();
  if (!v.sources.length) return `<div class="card"><h2>Welcome</h2><p>No data yet. Start in <button class="btn link" data-action="tab" data-tab="import">Import</button>: drop the export of a source tool. Then add your team and roles in <button class="btn link" data-action="tab" data-tab="settings">Settings</button>.</p></div>`;
  const rot = v.rotations, req = v.requests.filter(r => r.status === 'pending'), acc = v.access;
  const mine = person ? req.filter(r => mayDecide(r, person)) : [];
  const k = (cls, l, val, sub, tab, preset) => `<button class="kpi ${cls}" data-action="goto" data-tab="${tab}" data-preset="${esc(preset || '')}"><div class="l">${l}</div><div class="v">${val}</div><div class="s">${sub}</div></button>`;
  const kpis = [
    k('red', 'Overdue rotations', rot.filter(r => r.bucket === 'overdue').length, 'past their due date', 'rotations', 'b:overdue'),
    k('amber', `Due in ≤ ${s.warnDays} days`, rot.filter(r => r.bucket === 'week').length, 'rotations this week', 'rotations', 'b:week'),
    k('blue', `Due in ≤ ${s.dueSoonDays} days`, rot.filter(r => r.bucket === 'month').length, 'rotations to plan', 'rotations', 'b:month'),
    k('amber', 'Pending approvals', req.length, `${req.filter(r => r.age >= s.oldRequestDays).length} older than ${s.oldRequestDays} days`, 'requests', ''),
    flowMode()
      ? k(req.filter(r => r.local.state === 'none').length ? 'red' : 'green', 'Not sent yet', req.filter(r => r.local.state === 'none').length, 'pending, not sent to approvers', 'requests', 'notsent')
      : k(mine.length ? 'red' : 'green', 'Waiting for you', person ? mine.length : '—', person ? 'requests your roles can approve' : 'choose who you are (top right)', 'requests', 'mine'),
    k('blue', 'Access expiring', acc.filter(a => ['expired', 'week', 'month'].includes(a.bucket)).length, `expired or within ${s.dueSoonDays} days`, 'access', 'b:soon')
  ].join('');
  const attn = [
    ...rot.filter(r => r.bucket === 'overdue' || r.bucket === 'week').map(r => ({ w: r.daysLeft, html: `${bucketPill(r.bucket, r.daysLeft)}<span class="what"><b>Rotate</b> ${esc(r.accountName)} <span class="muted">· ${esc(r.platform || '')}${r.owner ? ' · owner ' + esc(r.owner) : ''}</span></span>`, key: r.key })),
    ...req.filter(r => r.age >= s.oldRequestDays).map(r => ({ w: -r.age + s.oldRequestDays - 1, html: `<span class="pill p-amber">${r.age} d open</span><span class="what"><b>Approve</b> ${esc(r.requestType || 'request')} for ${esc(r.requestedFor || '—')} on ${esc(r.accountName)} <span class="muted">· waits for ${esc(r.roles.map(x => x.name).join(', ') || 'no role defined')}</span></span>`, key: r.key })),
    ...acc.filter(a => a.bucket === 'expired' || a.bucket === 'week').map(a => ({ w: a.daysLeft, html: `${bucketPill(a.bucket, a.daysLeft)}<span class="what"><b>Access</b> of ${esc(a.person)} to ${esc(a.accountName)} <span class="muted">· ${esc(a.accessRole || '')}</span></span>`, key: a.key }))
  ].sort((a, b) => a.w - b.w).slice(0, 12);
  const fresh = v.sources.map(x => `<div class="${!x.latest ? 'none' : x.stale ? 'stale' : ''}"><b>${esc(x.src.name)}</b> <span class="muted">· ${esc(KINDS[x.src.kind].label)}</span><br>
      ${x.latest ? `Imported ${ago(x.latest.importedAt)} by ${esc(x.latest.importedBy)} · ${x.latest.rowCount} rows` : 'Never imported'}
      ${x.stale && x.latest ? '<br><span class="pill p-amber">Stale — import a fresh export</span>' : ''}
      ${v.diffs[x.src.id] ? `<br><span class="muted">vs. previous: +${v.diffs[x.src.id].added} new, −${v.diffs[x.src.id].removed} gone${x.src.kind === 'request' ? `, ${v.diffs[x.src.id].resolved} resolved` : ''}</span>` : ''}</div>`).join('');
  return `<div class="kpis">${kpis}</div>
    <div class="grid2">
      <div class="card"><h2>Needs attention <small>most urgent first</small></h2>${attn.length ? `<ul class="attn">${attn.map(a => `<li data-action="open" data-key="${esc(a.key)}">${a.html}</li>`).join('')}</ul>` : '<div class="empty">Nothing urgent. 👍</div>'}</div>
      <div class="card"><h2>Data freshness <small>the tool is only as current as the last import</small></h2><div class="fresh">${fresh}</div></div>
    </div>`;
}

/* ---------- rotations ---------- */
const ROT_COLS = [
  { k: 'accountName', l: 'Account', r: i => `<b>${esc(i.accountName)}</b>` },
  { k: 'platform', l: 'Platform' }, { k: 'spokesperson', l: 'Spokesperson' }, { k: 'owner', l: 'Owner' },
  { k: 'lastRotated', l: 'Last rotated', r: i => fmtDate(i.lastRotated) },
  { k: 'due', l: 'Next due', r: i => fmtDate(i.due) + (i.computedDue ? ' <span class="muted small" title="Computed from last rotation + interval">calc.</span>' : '') },
  { k: 'daysLeft', l: 'Status', r: i => bucketPill(i.bucket, i.daysLeft) },
  { k: 'assigned', l: 'Assigned', r: assignedCell, sv: i => i.assigned && i.assigned.name },
  { k: 'notes', l: '', r: notesCell, nosort: true }
];
function vRotations() {
  const t = 'rotations', q = fval(t, 'q'), b = fval(t, 'b'), pl = fval(t, 'platform');
  if (!ui.sort[t]) ui.sort[t] = { k: 'daysLeft', d: 1 };
  const items = sortItems(t, view.rotations.filter(i => textMatch(q, i.accountName, i.spokesperson, i.owner, i.platform) && (!b || i.bucket === b) && (!pl || i.platform === pl)), ROT_COLS);
  return `<div class="card"><h2>Credential rotations <small>${items.length} of ${view.rotations.length}</small></h2>
    <div class="toolbar">${searchBox(t, 'Account, spokesperson, owner…')}
      ${selectFilter(t, 'b', 'Status', [['overdue', 'Overdue'], ['week', '≤ ' + cfg.settings.warnDays + ' days'], ['month', '≤ ' + cfg.settings.dueSoonDays + ' days'], ['ok', 'OK'], ['unknown', 'No date']])}
      ${selectFilter(t, 'platform', 'Platform', platforms(view.rotations))}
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
  { k: 'status', l: 'Source status', r: i => statusPill(i.status) },
  { k: 'local', l: 'Recorded here', r: i => localPill(i.local), sv: i => i.local.state },
  { k: 'assigned', l: 'Assigned', r: assignedCell, sv: i => i.assigned && i.assigned.name }
];
function vRequests() {
  const t = 'requests', q = fval(t, 'q'), pl = fval(t, 'platform'), mine = fval(t, 'mine') === '1', notsent = fval(t, 'notsent') === '1', person = me(), fm = flowMode();
  if (!ui.sort[t]) ui.sort[t] = { k: 'age', d: -1 };
  const items = sortItems(t, view.requests.filter(i => (ui.showAll || i.status === 'pending') && textMatch(q, i.requestId, i.accountName, i.requestedFor, i.requestedBy, i.requestType) && (!pl || i.platform === pl) && (fm ? !notsent || i.local.state === 'none' : !mine || mayDecide(i, person))), REQ_COLS);
  return `<div class="card"><h2>Access approvals <small>${items.length} shown</small></h2>
    <div class="toolbar">${searchBox(t, 'Request, account, person…')}
      ${selectFilter(t, 'platform', 'Platform', platforms(view.requests))}
      ${fm ? `<label class="chk"><input type="checkbox" data-change="notsent" ${notsent ? 'checked' : ''}> Not sent yet</label>` : `<label class="chk"><input type="checkbox" data-change="mine" ${mine ? 'checked' : ''} ${person ? '' : 'disabled'}> Waiting for me</label>`}
      <label class="chk"><input type="checkbox" data-change="showAll" ${ui.showAll ? 'checked' : ''}> Include closed</label>
      <span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="${t}">Export CSV</button></div>
    ${tableHTML(t, REQ_COLS, items, view.requests.length ? 'No request matches the filter.' : 'No request data imported yet.')}
    <p class="hint" style="margin-top:.6rem">"Source status" comes from the last export. ${fm ? 'Approvals run in Teams/Outlook via Power Automate; the result appears here a few minutes after the approvers respond' : 'Decisions recorded here are the team\'s record'} — mirror them in the source tool.</p></div>`;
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
  const hist = [...data.imports].sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 15).map(i => `<tr><td>${fmtTs(i.importedAt)}</td><td>${esc(i.sourceName)}</td><td>${esc(i.fileName)}</td><td class="num">${i.rowCount}</td><td>${esc(i.importedBy)}</td></tr>`).join('');
  return `<div class="card"><h2>Import an export <small>CSV, TSV, XLSX or JSON from a source tool</small></h2>
      <div class="drop" id="drop"><p><b>Drop an export file here</b> or <label class="btn link" style="cursor:pointer">choose a file<input type="file" id="fileIn" accept=".csv,.tsv,.txt,.xlsx,.json" hidden></label></p>
      <p class="hint">The file is read in this browser only. Only the columns you map are saved; everything else is dropped.</p></div></div>
    <div class="card"><h2>Sources <small>one per source tool; the mapping is remembered</small></h2>
      ${view.sources.length ? `<div class="scroll"><table><thead><tr><th>Source</th><th>Kind</th><th>Mapped columns</th><th>Last import</th><th class="num">Rows</th><th>Freshness</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No sources yet. Your first import creates one.</div>'}</div>
    <div class="card"><h2>Import history</h2>${hist ? `<div class="scroll"><table><thead><tr><th>When</th><th>Source</th><th>File</th><th class="num">Rows</th><th>By</th></tr></thead><tbody>${hist}</tbody></table></div>` : '<div class="empty">No imports yet.</div>'}</div>`;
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
    case 'approval_requested': return `sent ${what} to approvers (${(p.approverEmails || []).join(', ')})`;
    case 'approval_completed': return `${p.outcome === 'approved' ? 'approved' : 'rejected'} ${what} via Power Automate — ${(p.responses || []).map(r => (r.name || r.email) + ': ' + r.response).join('; ')}`;
    case 'settings_set': return `changed setting ${p.key} to ${typeof p.value === 'object' ? JSON.stringify(p.value) : p.value}`;
    case 'source_upsert': return `saved source ${p.name} (${p.kind})`;
    case 'source_remove': return `removed a source`;
    case 'alias_set': return `set alias ${p.alias} → ${p.canonical}`;
    case 'alias_remove': return `removed alias ${p.alias}`;
    default: return e.type;
  }
}
function activityRows() {
  return [
    ...data.events.map(e => ({ at: e.at, by: e.by, account: e.account || '', text: describeEvent(e), key: e.payload && e.payload.itemKey })),
    ...data.imports.map(i => ({ at: i.importedAt, by: i.importedBy, text: `imported ${i.rowCount} rows into ${i.sourceName} from ${i.fileName}` }))
  ].sort((a, b) => b.at.localeCompare(a.at));
}
function vActivity() {
  const t = 'activity', q = fval(t, 'q');
  const rows = activityRows().filter(r => textMatch(q, r.by, r.text));
  return `<div class="card"><h2>Activity <small>${store && store.mode === 'lists' ? 'every change is an item in AA_Events; “signed in as” is the SharePoint account that wrote it' : 'every change is a separate file in the shared folder; SharePoint also records who uploaded each one'}</small></h2>
    <div class="toolbar">${searchBox(t, 'Person or text…')}<span class="spacer"></span><button class="btn sm" data-action="csv" data-tab="activity">Export CSV</button></div>
    ${rows.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>${rows.slice(0, 400).map(r => `<tr class="${r.key && view.byKey.has(r.key) ? 'click' : ''}" ${r.key && view.byKey.has(r.key) ? `data-action="open" data-key="${esc(r.key)}"` : ''}><td style="white-space:nowrap">${fmtTs(r.at)}</td><td>${esc(r.by)}${r.account ? `<br><span class="muted small">signed in as ${esc(r.account)}</span>` : ''}</td><td>${esc(r.text)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No activity.</div>'}</div>`;
}

/* ---------- settings ---------- */
function vSettings() {
  const c = cfg, s = c.settings;
  const roles = Object.values(c.roles).filter(r => !r.builtIn).sort((a, b) => a.name.localeCompare(b.name));
  const people = Object.values(c.people).sort((a, b) => a.name.localeCompare(b.name));
  const plat = Object.entries(s.platformRotationDays || {}).map(([k, v]) => `${k}=${v}`).join(', ');
  return `<div class="grid2">
    <div class="card"><h2>People <button class="btn sm primary" data-action="editPerson">Add person</button></h2>
      ${people.length ? `<table><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th></th></tr></thead><tbody>${people.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.email || '')}</td><td>${tags((p.roles || []).map(r => (c.roles[r] || {}).name).filter(Boolean))}</td><td style="white-space:nowrap"><button class="btn sm" data-action="editPerson" data-id="${esc(p.id)}">Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No people yet. Add your team, then everyone picks their name at the top right.</div>'}
      <p class="hint" style="margin-top:.5rem">"You are" is not a login: it labels your entries. SharePoint keeps the real author of each file in its version history.</p></div>
    <div class="card"><h2>Roles — who may approve what <button class="btn sm primary" data-action="editRole">Add role</button></h2>
      ${roles.length ? `<table><thead><tr><th>Role</th><th>Request types</th><th>Platforms</th><th class="num">People</th><th></th></tr></thead><tbody>${roles.map(r => `<tr><td><b>${esc(r.name)}</b><br><span class="muted small">${esc(r.description || '')}</span></td><td>${tags(list(r.requestTypes).map(x => x === '*' ? 'all' : x))}</td><td>${tags(list(r.platforms).map(x => x === '*' ? 'all' : x))}</td><td class="num">${people.filter(p => (p.roles || []).includes(r.id)).length}</td><td><button class="btn sm" data-action="editRole" data-id="${esc(r.id)}">Edit</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No roles.</div>'}
      <p class="hint" style="margin-top:.5rem">A request can be approved by anyone holding a role whose request types and platforms both match it. Nobody can approve a request for themselves.</p></div>
  </div>
  <div class="grid2">
    <div class="card"><h2>Rules and thresholds</h2>
      <div class="form">
        <label for="s-def">Rotation interval (days)</label><input id="s-def" type="number" min="1" value="${esc(s.defaultRotationDays)}" data-setting="defaultRotationDays">
        <label for="s-plat">Per platform</label><div><input id="s-plat" type="text" style="width:100%" value="${esc(plat)}" data-setting="platformRotationDays" placeholder="e.g. LinkedIn=90, X=60"><div class="hint">Used when an export only has the last rotation date.</div></div>
        <label for="s-warn">"Urgent" within (days)</label><input id="s-warn" type="number" min="1" value="${esc(s.warnDays)}" data-setting="warnDays">
        <label for="s-soon">"Due soon" within (days)</label><input id="s-soon" type="number" min="1" value="${esc(s.dueSoonDays)}" data-setting="dueSoonDays">
        <label for="s-old">Flag requests older than (days)</label><input id="s-old" type="number" min="1" value="${esc(s.oldRequestDays)}" data-setting="oldRequestDays">
        <label for="s-stale">Source is stale after (days)</label><input id="s-stale" type="number" min="1" value="${esc(s.staleAfterDays)}" data-setting="staleAfterDays">
        <label for="s-mode">Approvals are decided</label><div><select id="s-mode" data-setting="approvalMode"><option value="tool" ${s.approvalMode !== 'flow' ? 'selected' : ''}>In this tool</option><option value="flow" ${s.approvalMode === 'flow' ? 'selected' : ''}>Via Power Automate (Teams/Outlook)</option></select><div class="hint">Needs the approval flow: power-automate/approval-flow.md</div></div>
        <label for="s-req">Approvals needed</label><select id="s-req" data-setting="requiredApprovals"><option value="1" ${s.requiredApprovals == 1 ? 'selected' : ''}>1 person</option><option value="2" ${s.requiredApprovals == 2 ? 'selected' : ''}>2 people (four-eyes)</option></select>
      </div>
      <div class="actions" style="display:flex;justify-content:flex-end;margin-top:.75rem"><button class="btn primary" data-action="saveSettings">Save rules</button></div></div>
    <div class="card"><h2>Account aliases <small>join the same account across tools</small></h2>
      <div class="toolbar"><input type="text" id="al-a" placeholder="Name in an export, e.g. CEO LinkedIn"><span>→</span><input type="text" id="al-c" placeholder="Canonical name, e.g. @ceo_office"><button class="btn sm" data-action="addAlias">Add</button></div>
      ${Object.values(c.aliases).length ? `<table><tbody>${Object.values(c.aliases).map(a => `<tr><td>${esc(a.alias)}</td><td>→ <b>${esc(a.canonical)}</b></td><td><button class="btn sm" data-action="removeAlias" data-alias="${esc(a.alias)}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No aliases.</div>'}
      <h2 style="margin-top:1rem">Configuration backup</h2>
      <p class="small">Export roles, people, rules, sources and aliases as one JSON file, or load such a file into another folder.</p>
      <div class="toolbar" style="margin-top:.5rem"><button class="btn sm" data-action="exportConfig">Export configuration</button><label class="btn sm">Import configuration<input type="file" id="cfgIn" accept=".json" hidden></label></div></div>
  </div>`;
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
    else if (k === 'request') facts = [['Request', esc(it.requestId || '—')], ['Platform', esc(it.platform || '—')], ['Type', esc(it.requestType || '—')], ['Requested for', esc(it.requestedFor || '—')], ['Requested by', esc(it.requestedBy || '—')], ['Requested on', fmtDate(it.requestedAt) + (it.age != null ? ` (${it.age} days ago)` : '')], ['Due by', fmtDate(it.dueBy)], ['Source status', statusPill(it.status) + (it.statusRaw ? ` <span class="muted small">“${esc(it.statusRaw)}”</span>` : '')], ['Approver in source', esc(it.approver || '—')]];
    else facts = [['Account', esc(it.accountName)], ['Platform', esc(it.platform || '—')], ['Access role', esc(it.accessRole || '—')], ['Granted', fmtDate(it.grantedAt) + (it.grantedBy ? ' by ' + esc(it.grantedBy) : '')], ['Expires', fmtDate(it.expiresAt) + ' ' + bucketPill(it.bucket, it.expiresAt ? it.daysLeft : null)]];
    facts.push(['From', `${esc(it.sourceName)}`]);
    let decision = '';
    if (k === 'request') {
      const eligible = peopleWithRoles(cfg, it.roles);
      const chk = decideCheck(it, person), can = chk.ok;
      const why = can ? '' : ({
        'no-person': 'Choose who you are (top right) to record a decision.',
        self: 'You cannot approve a request that concerns yourself.',
        'already-decided': 'You already recorded your decision.',
        awaiting: 'Your decision is awaiting confirmation of your sign-in.',
        'no-email': 'Add your e-mail address in Settings › People to record decisions.',
        'no-role': 'None of your roles may approve this request.'
      })[chk.reason] || '';
      const fl = it.flow || {}, emails = approverEmailsFor(cfg, it);
      const flowBlock = fl.completed
        ? `<div class="note"><b>${{ approved: 'Approved', rejected: 'Rejected' }[it.local.state] || 'Result not counted'} via Power Automate</b> · ${fmtTs(fl.completed.at)}<div class="meta">Responders signed in with Microsoft 365</div></div>`
          + (fl.completed.responses || []).map((r, i) => { const ck = (fl.completed.checked || [])[i]; return `<div class="note">${esc(r.name || r.email)} <span class="muted small">${esc(r.email || '')}</span> — <b>${esc(r.response)}</b>${r.comments ? ': ' + esc(r.comments) : ''}${ck && ck.status !== 'valid' ? ` <span class="pill p-grey">not counted · ${esc(ck.reason || ck.status)}</span>` : ''}<div class="meta">${fmtTs(r.at)}</div></div>`; }).join('')
        : fl.requested
          ? `<div class="note"><b>Sent to approvers</b> by ${esc(fl.requested.by)} · ${fmtTs(fl.requested.at)}<div class="meta">Waiting for a response in Teams/Outlook: ${esc(fl.requested.approverEmails.join(', '))}</div></div>`
          : it.status === 'pending' && flowMode()
            ? (emails.length
                ? `<button class="btn primary" data-action="sendApproval">Send to approvers</button><p class="hint">Power Automate starts an approval for ${esc(emails.join(', '))}. ${requiredOf(cfg, 'access-approvals', 'decide') > 1 ? 'Everyone must approve.' : 'The first response decides.'}</p>`
                : '<p class="hint">Nobody with a matching role has an email address. Add emails in Settings › People.</p>')
            : '';
      decision = `<h4>Approval</h4>${kv2([['Approver roles', it.roles.length ? tags(it.roles.map(r => r.name)) : '<span class="pill p-red">No role matches — check Settings › Roles</span>'], ['Who can approve', eligible.length ? esc(eligible.map(p => p.name).join(', ')) : '<span class="muted">nobody yet</span>'], ['Recorded here', localPill(it.local) || '<span class="muted">nothing yet</span>']])}
        ${flowBlock}
        ${it.local.list.map(dc => `<div class="note"><b>${dc.decision === 'approved' ? 'Approved' : 'Rejected'}</b> by ${esc(dc.by)}${dc.label ? ` <span class="muted small">(name ≠ sign-in: ${esc(dc.label)})</span>` : ''}${dc.comment ? ': ' + esc(dc.comment) : ''}<div class="meta">${fmtTs(dc.at)}</div></div>`).join('')}
        ${(it.uncounted || []).map(dc => `<div class="note"><b>${dc.decision === 'approved' ? 'Approved' : 'Rejected'}</b> by ${esc(dc.by)}${dc.comment ? ': ' + esc(dc.comment) : ''} <span class="pill p-grey">${esc(UNCOUNTED_LABEL[dc.status] || dc.status)}${dc.reason ? ' · ' + esc(dc.reason) : ''}</span><div class="meta">${fmtTs(dc.at)} · not counted</div></div>`).join('')}
        ${can ? `<textarea id="decComment" placeholder="Comment (optional)"></textarea><div class="toolbar" style="margin-top:.4rem"><button class="btn primary" data-action="decide" data-decision="approved">Approve</button><button class="btn" data-action="decide" data-decision="rejected">Reject</button></div><p class="hint">After deciding here, also complete it in the source tool.</p>` : why ? `<p class="hint">${esc(why)}</p>` : ''}`;
    }
    const hist = data.events.filter(e => e.payload && e.payload.itemKey === key).sort((a, b) => b.at.localeCompare(a.at));
    body = `<p class="muted small">${esc(KINDS[k].single)}</p><h3>${esc(k === 'access' ? it.person : it.accountName)}</h3>
      ${kv2(facts)}${decision}
      <h4>Assigned to</h4><select data-change="assign" style="width:100%"><option value="">— nobody —</option>${people.map(p => `<option value="${esc(p.id)}" ${it.assigned && it.assigned.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <h4>Notes (${it.notes.length})</h4>${it.notes.map(n => `<div class="note">${esc(n.text)}<div class="meta">${esc(n.by)} · ${fmtTs(n.at)}</div></div>`).join('') || '<p class="muted small">No notes yet.</p>'}
      <textarea id="noteText" placeholder="Add a note — e.g. 'Rotated on 12 Dec, waiting for the export to update'"></textarea>
      <div class="toolbar" style="margin-top:.4rem"><button class="btn sm primary" data-action="addNote">Add note</button></div>
      <h4>History</h4>${hist.length ? hist.map(e => `<div class="note">${esc(describeEvent(e))}<div class="meta">${esc(e.by)} · ${fmtTs(e.at)}</div></div>`).join('') : '<p class="muted small">No team activity on this item.</p>'}`;
  }
  d.innerHTML = `<button class="btn sm close" data-action="closeDrawer">Close</button>${body}`;
  d.classList.add('open');
}
function closeDrawer() { ui.drawer = null; $('#drawer').classList.remove('open'); }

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
    wiz = { file, parsed, sheetIdx, headerRow: guessHeaderRow(parsed.sheets[sheetIdx].rows), sourceId: '', newName: '', kind: 'rotation', mapping: {}, dateFormat: 'auto', statusMap: {} };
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
  if (src) { wiz.kind = src.kind; wiz.mapping = { ...src.mapping }; wiz.dateFormat = src.dateFormat || 'auto'; wiz.statusMap = { ...(src.statusMap || {}) }; }
  else { wiz.mapping = suggestMapping(wiz.kind, headers); wiz.statusMap = {}; }
}
function wizNormalize() {
  const headers = wizHeaders(), idx = {};
  headers.forEach((h, i) => idx[h] = i);
  const fields = KINDS[wiz.kind].fields;
  const out = [], warn = { badDate: 0, missing: 0 };
  for (const row of wizRows().slice(wiz.headerRow + 1)) {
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
    out.push(r);
  }
  return { records: out, warn };
}
function wizBlocked() {
  const missing = REQUIRED[wiz.kind].some(g => !g.some(f => wiz.mapping[f]));
  return missing || !wizNormalize().records.length || (!cfg.sources[wiz.sourceId] && !wiz.newName.trim());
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
    <div class="step"><div class="t">1 · Where is the data?</div><div class="form">
      ${sheets.length > 1 ? `<label>Sheet</label><select data-wiz="sheetIdx">${sheets.map((s, i) => `<option value="${i}" ${i === wiz.sheetIdx ? 'selected' : ''}>${esc(s.name)} (${s.rows.length} rows)</option>`).join('')}</select>` : ''}
      <label>Header row</label><div><select data-wiz="headerRow">${rows.slice(0, 15).map((r, i) => `<option value="${i}" ${i === wiz.headerRow ? 'selected' : ''}>Row ${i + 1}: ${esc(r.filter(Boolean).slice(0, 5).join(' · ').slice(0, 90))}</option>`).join('')}</select><div class="hint">Some exports put a title above the column names.</div></div>
    </div></div>
    <div class="step"><div class="t">2 · Which source tool is this?</div><div class="form">
      <label>Source</label><select data-wiz="sourceId"><option value="">New source…</option>${Object.values(cfg.sources).map(s => `<option value="${esc(s.id)}" ${s.id === wiz.sourceId ? 'selected' : ''}>${esc(s.name)} (${esc(KINDS[s.kind].label)})</option>`).join('')}</select>
      ${src ? '' : `<label>Name</label><input type="text" data-wiz="newName" value="${esc(wiz.newName)}" placeholder="e.g. Credential vault export">
      <label>It contains</label><select data-wiz="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === wiz.kind ? 'selected' : ''}>${v.label} — ${{ rotation: 'when credentials must be rotated', request: 'access requests waiting for approval', access: 'who has access to which account' }[k]}</option>`).join('')}</select>`}
    </div>${src ? '<p class="hint" style="margin-top:.3rem">Columns matched a saved source. Its mapping is pre-filled.</p>' : ''}</div>
    <div class="step"><div class="t">3 · Map the columns <span style="text-transform:none;letter-spacing:0;font-weight:400">— required: ${esc(req)}</span></div><div class="form">
      ${fields.map(([key, label, type]) => `<label>${esc(label)}${type === 'date' ? ' <span class="hint">date</span>' : ''}</label><select data-map="${key}"><option value="">— not in this export —</option>${headers.map(h => `<option ${wiz.mapping[key] === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>`).join('')}
      <label>Date format</label><select data-wiz="dateFormat">${[['auto', 'Detect automatically'], ['dmy', 'Day first (31.12.2026 or 31/12/2026)'], ['mdy', 'Month first (12/31/2026)'], ['excel', 'Excel serial numbers']].map(([v, l]) => `<option value="${v}" ${wiz.dateFormat === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div></div>
    ${rawStatuses.length ? `<div class="step"><div class="t">4 · What do the status values mean?</div><div class="form">${rawStatuses.map(rs => `<label>“${esc(rs)}”</label><select data-status="${esc(rs)}">${Object.entries(STATUS_LABEL).map(([k, l]) => `<option value="${k}" ${(wiz.statusMap[rs] || defaultStatus(rs)) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`).join('')}</div></div>` : ''}
    <div class="step"><div class="t">Preview — saved exactly like this</div>
      ${missingReq.length ? `<div class="banner warn">Map the required fields: ${esc(missingReq.map(g => g.map(f => fields.find(x => x[0] === f)[1]).join(' or ')).join(', '))}.</div>` : `
      <p class="small">${records.length} records will be imported.${warn.missing ? ` ${warn.missing} rows skipped (required fields empty).` : ''}${warn.badDate ? ` <b>${warn.badDate} dates could not be read</b> — check the date format.` : ''}</p>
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
  const next = { id: src ? src.id : slug(wiz.newName) + '-' + uid().slice(0, 4), name: src ? src.name : wiz.newName.trim(), kind: wiz.kind, headers, mapping, dateFormat: wiz.dateFormat, statusMap: { ...(src && src.statusMap || {}), ...statusMap }, staleAfterDays: src ? src.staleAfterDays : undefined };
  if (!src || JSON.stringify([src.mapping, src.dateFormat, src.statusMap, src.headers]) !== JSON.stringify([next.mapping, next.dateFormat, next.statusMap, next.headers])) await emit('source_upsert', next, { silent: true });
  const p = me();
  const imp = { id: uid(), sourceId: next.id, sourceName: next.name, kind: next.kind, importedAt: new Date().toISOString(), importedBy: p ? p.name : 'unknown', fileName: wiz.file.name, rowCount: records.length, records };
  await store.writeImport(imp);
  data.imports.push(imp);
  closeModal(); wiz = null;
  refresh(); scheduleDigest();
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
    <label for="pe-e">Email</label><div><input id="pe-e" type="email" value="${esc(p.email || '')}" style="width:100%"><div class="hint">Used for the reminder emails.</div></div>
    <label>Roles</label><div>${roles.map(r => `<label class="chk"><input type="checkbox" class="pe-r" value="${esc(r.id)}" ${(p.roles || []).includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('') || '<span class="muted small">No roles defined.</span>'}</div>
  </div><div class="actions">${id ? '<button class="btn" data-action="removePerson" data-id="' + esc(id) + '" style="margin-right:auto">Remove</button>' : ''}<button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="savePerson" data-id="${esc(p.id)}">Save</button></div>`);
}
function editRole(id) {
  const r = cfg.roles[id] || { id: 'r-' + uid(), name: '', description: '', requestTypes: ['*'], platforms: ['*'] };
  const known = [...new Set(view.requests.map(x => x.requestType).filter(Boolean))].sort();
  openModal(`<h3>${id ? 'Edit role' : 'Add role'}</h3><div class="form">
    <label for="ro-n">Name</label><input id="ro-n" type="text" value="${esc(r.name)}">
    <label for="ro-d">Description</label><input id="ro-d" type="text" value="${esc(r.description || '')}">
    <label for="ro-t">May approve request types</label><div><input id="ro-t" type="text" style="width:100%" value="${esc(list(r.requestTypes).join(', '))}"><div class="hint">Comma-separated, * = all.${known.length ? ' Types in your data: ' + esc(known.join(', ')) : ''}</div></div>
    <label for="ro-p">For platforms</label><div><input id="ro-p" type="text" style="width:100%" value="${esc(list(r.platforms).join(', '))}"><div class="hint">Comma-separated, * = all.</div></div>
  </div><div class="actions">${id ? '<button class="btn" data-action="removeRole" data-id="' + esc(id) + '" style="margin-right:auto">Remove</button>' : ''}<button class="btn" data-action="modalNo">Cancel</button><button class="btn primary" data-action="saveRole" data-id="${esc(r.id)}">Save</button></div>`);
}
async function saveSettings() {
  const s = cfg.settings, changes = [];
  document.querySelectorAll('[data-setting]').forEach(el => {
    const k = el.dataset.setting;
    let v = el.value;
    if (k === 'approvalMode') v = el.value;
    else if (k === 'platformRotationDays') { v = {}; el.value.split(',').forEach(pair => { const [a, b] = pair.split('='); if (a && b && +b > 0) v[norm(a)] = +b; }); }
    else { v = Number(v); if (!(v > 0)) return; }
    if (JSON.stringify(v) !== JSON.stringify(s[k])) changes.push([k, v]);
  });
  for (const [k, v] of changes) await emit('settings_set', { key: k, value: v }, { silent: true });
  refresh(); scheduleDigest();
  toast(changes.length ? `Saved ${changes.length} change(s)` : 'Nothing changed');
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
    for (const [k, v] of Object.entries(j.settings || {})) if (JSON.stringify(v) !== JSON.stringify(cfg.settings[k])) await emit('settings_set', { key: k, value: v }, { silent: true });
    for (const r of (j.roles || []).filter(r => r.id !== 'admin')) await emit('role_upsert', r, { silent: true });  // the built-in admin role is never written
    for (const p of j.people || []) await emit('person_upsert', p, { silent: true });
    for (const s of j.sources || []) await emit('source_upsert', s, { silent: true });
    for (const a of j.aliases || []) await emit('alias_set', a, { silent: true });
    refresh(); scheduleDigest(); toast('Configuration loaded');
  } catch (e) { toast('Cannot load: ' + e.message); }
}
function exportCSV(tab) {
  let rows;
  if (tab === 'rotations') rows = [['Account', 'Platform', 'Spokesperson', 'Owner', 'Last rotated', 'Next due', 'Days left', 'Status', 'Assigned', 'Source'], ...view.rotations.map(i => [i.accountName, i.platform, i.spokesperson, i.owner, i.lastRotated, i.due, i.daysLeft, BUCKET[i.bucket][0], i.assigned ? i.assigned.name : '', i.sourceName])];
  else if (tab === 'requests') rows = [['Request', 'Account', 'Platform', 'Type', 'Requested for', 'Requested by', 'Requested on', 'Age (days)', 'Source status', 'Approver roles', 'Recorded here', 'Assigned', 'Source'], ...view.requests.map(i => [i.requestId, i.accountName, i.platform, i.requestType, i.requestedFor, i.requestedBy, i.requestedAt, i.age, STATUS_LABEL[i.status], i.roles.map(r => r.name).join('; '), i.local.state, i.assigned ? i.assigned.name : '', i.sourceName])];
  else if (tab === 'access') rows = [['Person', 'Account', 'Platform', 'Access role', 'Granted', 'Expires', 'Days left', 'Source'], ...view.access.map(i => [i.person, i.accountName, i.platform, i.accessRole, i.grantedAt, i.expiresAt, i.daysLeft, i.sourceName])];
  else rows = [['When', 'Who', 'What'], ...activityRows().map(r => [r.at, r.by, r.text])];
  download(`access-approvals-${tab}-${isoDate(new Date())}.csv`, toCSV(rows), 'text/csv');
}

/* =========================================================================
   Connecting a store
   ========================================================================= */
let pollTimer = null;
async function useStore(s) {
  store = s; data.events = []; data.imports = []; data.stamps = {}; closeDrawer();
  const n = await store.loadNew();
  data.events.push(...n.events); data.imports.push(...n.imports); Object.assign(data.stamps, n.stamps);
  ui.tab = 'overview';
  refresh();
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
    if (n.events.length || n.imports.length || ns) {
      data.events.push(...n.events); data.imports.push(...n.imports); Object.assign(data.stamps, n.stamps);
      if (!$('#overlay').classList.contains('open')) refresh();
      if (n.events.length || n.imports.length) toast(`${n.events.length + n.imports.length} update(s) from the team`);
    }
  } catch (e) {
    const info = document.getElementById('syncInfo');
    if (info) info.textContent = store.mode === 'lists' ? (e.status === 401 || e.status === 403 ? 'signed out of SharePoint — reload the page' : 'SharePoint not reachable — retrying') : 'folder not readable — reconnect';
  }
}
async function openFolder(handle) {
  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') { toast('Permission to edit the folder was not granted'); return; }
  const fsStore = new FolderStore(handle);
  const ws = await fsStore.readWorkspace();
  // only a folder without any event file is new: an unreadable workspace.json (not synced yet) must not re-initialise
  const fresh = !ws && !(await fsStore.hasEvents());
  if (!ws) {
    const ok = await confirmModal('Set up this folder?', `“${esc(handle.name)}” is not an Access Approvals workspace yet. The tool will create the subfolders <code>events</code>, <code>imports</code> and <code>state</code> and a file <code>workspace.json</code>. Existing files are not touched.`, 'Set up folder');
    if (!ok) return;
    await fsStore.initWorkspace();
  }
  try { await kv.set('dir', handle); } catch {}
  await useStore(fsStore);
  // the first event of a new workspace: its verified sign-in becomes the first admin (spec 5.5)
  if (fresh) { await emit('workspace_initialized', {}, { silent: true, by: 'setup' }); for (const r of DEFAULT_ROLES) await emit('role_upsert', r, { silent: true, by: 'setup' }); refresh(); }
  if (!Object.keys(cfg.people).length) { ui.tab = 'settings'; refresh(); toast('Add your team first — then choose who you are at the top right'); }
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
  if (fresh) { await emit('workspace_initialized', {}, { silent: true, by: 'setup' }); for (const r of DEFAULT_ROLES) await emit('role_upsert', r, { silent: true, by: 'setup' }); refresh(); }
  spAutoMe();
  if (!Object.keys(cfg.people).length) { ui.tab = 'settings'; refresh(); toast('Add your team first — then choose who you are at the top right'); }
}
/* In list mode SharePoint knows who is signed in: preselect "You are" by e-mail */
function spAutoMe() {
  if (!store || store.mode !== 'lists' || !store.user || me()) return;
  const em = norm(store.user.Email || '');
  const p = em && Object.values(cfg.people).find(x => norm(x.email || '') === em);
  if (p) { localStorage.setItem('aa_me', p.id); refresh(); }
}

/* =========================================================================
   Events
   ========================================================================= */
document.addEventListener('click', async e => {
  const a = e.target.closest('[data-action]');
  if (!a) { if (e.target.id === 'overlay') closeModal(false); return; }
  const act = a.dataset.action;
  try {
    switch (act) {
      case 'tab': ui.tab = a.dataset.tab; closeDrawer(); refresh(); window.scrollTo(0, 0); break;
      case 'goto': {
        ui.tab = a.dataset.tab; ui.f[ui.tab] = {};
        const pr = a.dataset.preset;
        if (pr.startsWith('b:')) ui.f[ui.tab].b = pr.slice(2);
        if (pr === 'mine') ui.f[ui.tab].mine = '1';
        if (pr === 'notsent') ui.f[ui.tab].notsent = '1';
        refresh(); break;
      }
      case 'open': renderDrawer(a.dataset.key); break;
      case 'closeDrawer': closeDrawer(); break;
      case 'demo': await useStore(new DemoStore()); break;
      case 'connect': { const h = await window.showDirectoryPicker({ id: 'access-approvals', mode: 'readwrite' }); await openFolder(h); break; }
      case 'reconnect': { const h = await kv.get('dir'); if (h) await openFolder(h); break; }
      case 'spConnect': spConnectModal(); break;
      case 'spGo': { const u = $('#sp-url').value.trim(); closeModal(); await openLists(u); break; }
      case 'spReconnect': { const u = localStorage.getItem('aa_site'); if (u) await openLists(u); break; }
      case 'leave': store = null; clearInterval(pollTimer); closeDrawer(); renderHeader(); $('#nav').innerHTML = ''; renderView(); checkRemembered(); break;
      case 'csv': exportCSV(a.dataset.tab); break;
      case 'addNote': {
        const t = $('#noteText').value.trim();
        if (!t) { toast('Write a note first'); break; }
        await emit('note_added', { itemKey: ui.drawer, text: t }); toast('Note added'); break;
      }
      case 'decide': {
        const p = me(), it = view.byKey.get(ui.drawer);
        if (!p || !it || !mayDecide(it, p)) { toast('You cannot decide on this request'); break; }
        await emit('decision_recorded', { itemKey: ui.drawer, decision: a.dataset.decision, comment: ($('#decComment') || {}).value || '', byId: p.id });
        toast(a.dataset.decision === 'approved' ? 'Approval recorded — complete it in the source tool too' : 'Rejection recorded'); break;
      }
      case 'sendApproval': {
        const it = view.byKey.get(ui.drawer);
        if (!it || it.flow.requested || it.flow.completed) { toast('Already sent'); break; }
        const emails = approverEmailsFor(cfg, it);
        if (!emails.length) { toast('No approver email found'); break; }
        await emit('approval_requested', {
          itemKey: it.key, requestId: it.requestId || '', account: it.accountName, platform: it.platform || '', requestType: it.requestType || '',
          requestedFor: it.requestedFor || '', requestedBy: it.requestedBy || '', requestedAt: it.requestedAt || '', ageDays: it.age,
          approverRoles: it.roles.map(r => r.name), approverEmails: emails, requiredApprovals: requiredOf(cfg, 'access-approvals', 'decide'), sourceName: it.sourceName
        });
        toast(store.mode === 'demo' ? 'Demo: nothing is sent' : 'Sent — Power Automate picks it up within a few minutes');
        break;
      }
      case 'editPerson': editPerson(a.dataset.id); break;
      case 'savePerson': {
        const name = $('#pe-n').value.trim();
        if (!name) { toast('Name is required'); break; }
        const roles = [...document.querySelectorAll('.pe-r:checked')].map(x => x.value), email = $('#pe-e').value.trim();
        closeModal(); await emit('person_upsert', { id: a.dataset.id, name, email, roles });
        spAutoMe();
        if (!me()) { localStorage.setItem('aa_me', a.dataset.id); refresh(); }
        break;
      }
      case 'removePerson': closeModal(); await emit('person_remove', { id: a.dataset.id }); break;
      case 'editRole': editRole(a.dataset.id); break;
      case 'saveRole': {
        const name = $('#ro-n').value.trim();
        if (!name) { toast('Name is required'); break; }
        const r = { id: a.dataset.id, name, description: $('#ro-d').value.trim(), requestTypes: list($('#ro-t').value || '*'), platforms: list($('#ro-p').value || '*') };
        closeModal(); await emit('role_upsert', r); break;
      }
      case 'removeRole': closeModal(); await emit('role_remove', { id: a.dataset.id }); break;
      case 'saveSettings': await saveSettings(); break;
      case 'addAlias': {
        const al = $('#al-a').value.trim(), ca = $('#al-c').value.trim();
        if (!al || !ca) { toast('Enter both names'); break; }
        await emit('alias_set', { alias: al, canonical: ca }); break;
      }
      case 'removeAlias': await emit('alias_remove', { alias: a.dataset.alias }); break;
      case 'removeSource': {
        const s = cfg.sources[a.dataset.id];
        if (await confirmModal('Remove source?', `“${esc(s.name)}” and its data disappear from the views. Import files stay in the folder, so this can be undone by importing again.`, 'Remove')) await emit('source_remove', { id: s.id });
        break;
      }
      case 'exportConfig': exportConfig(); break;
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
  const f = e.target.dataset.filter;
  if (f) { const [tab, k] = f.split(':'); (ui.f[tab] = ui.f[tab] || {})[k] = e.target.value; renderView(); return; }
  if (wiz && e.target.dataset.wiz === 'newName') { wiz.newName = e.target.value; const b = document.querySelector('[data-action="wizCommit"]'); if (b) b.disabled = wizBlocked(); }
});
document.addEventListener('change', async e => {
  const t = e.target, ch = t.dataset.change;
  if (ch === 'me') { if (t.value) localStorage.setItem('aa_me', t.value); else localStorage.removeItem('aa_me'); refresh(); return; }
  if (ch === 'mine') { (ui.f.requests = ui.f.requests || {}).mine = t.checked ? '1' : ''; renderView(); return; }
  if (ch === 'showAll') { ui.showAll = t.checked; renderView(); return; }
  if (ch === 'notsent') { (ui.f.requests = ui.f.requests || {}).notsent = t.checked ? '1' : ''; renderView(); return; }
  if (ch === 'assign') { await emit('item_assigned', { itemKey: ui.drawer, personId: t.value }); toast('Assignment saved'); return; }
  if (t.dataset.filter) return;
  if (t.id === 'fileIn' && t.files[0]) { startImport(t.files[0]); t.value = ''; return; }
  if (t.id === 'cfgIn' && t.files[0]) { importConfig(t.files[0]); t.value = ''; return; }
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
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if ($('#overlay').classList.contains('open')) { closeModal(false); wiz = null; } else closeDrawer(); } });

async function checkRemembered() {
  const site = localStorage.getItem('aa_site'), sb = document.getElementById('btnSpReconnect');
  if (site && sb) { sb.style.display = ''; sb.textContent = `Reconnect ${site.replace(/^https:\/\//, '')}`; }
  if (typeof window.showDirectoryPicker !== 'function') return;
  try {
    const h = await kv.get('dir');
    const b = document.getElementById('btnReconnect');
    if (h && b) { b.style.display = ''; b.textContent = `Reconnect “${h.name}”`; }
  } catch {}
}


// Reminder recipients per account. Pure: no DOM, no I/O, no clock.
// Precedence, first level that yields a To recipient wins (the levels never merge):
// set by hand -> recipient list -> rule (HR directory) -> nobody (the digest routes to the team mailbox).
import { norm, normEmail, EMAIL_RE } from './util.js';
import { gpnKey, directoryOf } from './directory.js';

const emailOk = e => EMAIL_RE.test(e);
// Stored overrides keep valid addresses (normalised) and groups; anything else is dropped.
export function cleanRecipientEntries(to) {
  const out = [];
  for (const x of Array.isArray(to) ? to : []) {
    if (x && typeof x.group === 'string' && x.group.trim()) out.push({ group: x.group.trim() });
    else if (x && emailOk(normEmail(x.email))) out.push({ name: String(x.name || '').trim(), email: normEmail(x.email) });
  }
  return out;
}

// Group members: valid addresses (normalised), de-duplicated by e-mail; the GPN is kept when given.
export function cleanGroupMembers(members) {
  const seen = new Set(), out = [];
  for (const x of Array.isArray(members) ? members : []) {
    const email = normEmail(x && x.email);
    if (!emailOk(email) || seen.has(email)) continue;
    seen.add(email);
    const gpn = String(x.gpn == null ? '' : x.gpn).trim();
    out.push({ name: String(x.name || '').trim(), email, ...(gpn ? { gpn } : {}) });
  }
  return out;
}

// De-duplicated by e-mail, first name kept.
function uniqueByEmail(rows) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    const email = normEmail(r.email);
    if (!email || seen.has(email)) continue;
    seen.add(email); out.push({ name: r.name || '', email });
  }
  return out;
}

const groupByName = (c, name) => Object.values((c && c.groups) || {}).find(g => norm(g.name) === norm(name));
const accountPart = k => String(k || '').split('|')[0];

// The list level only: the most specific level with rows (sourceRef, account(+platform), safe) counts.
// A row without an e-mail counts only when it is a To row whose person names an existing group; otherwise it could
// shadow a broader level (a CC row adds nobody, so it never holds a level).
export function listRecipientsFor(c, v, item) {
  const rows = ((v && v.recipients) || []).filter(r => r.email || (r.role === 'To' && groupByName(c, r.person)));
  const ref = norm(item.sourceRef), safe = norm(item.safe);
  const byRef = ref ? rows.filter(r => norm(r.sourceRef) === ref) : [];
  const byAccount = rows.filter(r => r.accountKey && accountPart(r.accountKey) === accountPart(item.accountKey) && (!r.platform || r.accountKey === item.accountKey));
  const bySafe = safe ? rows.filter(r => norm(r.safe) === safe) : [];
  const hit = byRef.length ? byRef : byAccount.length ? byAccount : bySafe;
  const pick = role => uniqueByEmail(hit.filter(r => r.role === role).map(r => ({ name: r.person, email: r.email })));
  // To rows without an e-mail whose person may name a group (resolved in resolveRecipients, which knows the groups)
  const groupNames = [...new Set(hit.filter(r => r.role === 'To' && !r.email && r.person).map(r => r.person))];
  return { to: pick('To'), cc: pick('CC'), groupNames };
}

// Owner GPN: trailing digits after '-' or '_' at the end of the vault object name (the key form comes from gpnKey).
export function ownerGpnOf(sourceRef) {
  const m = /[-_](\d{6,10})$/.exec(String(sourceRef == null ? '' : sourceRef).trim());
  return m ? gpnKey(m[1]) : '';
}

// Rule level: the last modifier and/or the owner of the account, looked up in the HR directory.
// `rule` is the kind of the first person found; `both` lists the modifier first, then the owner.
function ruleRecipients(c, v, item) {
  const mode = c && c.settings ? c.settings.reminderRule : 'off';
  if (!['modifier', 'owner', 'both'].includes(mode)) return { to: [], via: 'none' };
  const dir = directoryOf(v), found = [];
  const add = (kind, key) => { const p = key && dir.get(key); if (p) found.push({ kind, name: p.name, email: p.email }); };
  if (mode !== 'owner') add('modifier', gpnKey(item.lastModifiedBy));
  if (mode !== 'modifier') add('owner', ownerGpnOf(item.sourceRef));
  const to = uniqueByEmail(found);
  return to.length ? { to, via: 'rule', rule: found[0].kind } : { to: [], via: 'none' };
}
// Groups: { group: id } entries become the members of the group (a missing group adds nothing); the result is
// de-duplicated by e-mail and `groups` lists the groups that were found.
function expandEntries(c, entries) {
  const groups = [], rows = [], known = (c && c.groups) || {};
  for (const x of entries) {
    if (x.group) {
      const g = known[x.group];
      if (g && !groups.some(y => y.id === g.id)) { groups.push({ id: g.id, name: g.name }); rows.push(...(g.members || [])); }
    } else if (x.email) rows.push(x);
  }
  return { to: uniqueByEmail(rows), groups };
}

export function resolveRecipients(c, v, item) {
  const list = listRecipientsFor(c, v, item);
  const hand = c && c.recipientOverrides ? c.recipientOverrides[item.accountKey] : null;
  if (hand) {
    const r = expandEntries(c, hand.to);
    // a hand-set empty list is deliberate (nobody); entries that expand to nobody (a missing group) fall through
    if (r.to.length || !hand.to.length) return { to: r.to, cc: list.cc, via: 'hand', groups: r.groups, setBy: hand.by, setAt: hand.at };
  }
  const fromList = expandEntries(c, [...list.to, ...list.groupNames.map(n => groupByName(c, n)).filter(Boolean).map(g => ({ group: g.id }))]);
  if (fromList.to.length) return { to: fromList.to, cc: list.cc, via: 'list', groups: fromList.groups };
  const rule = ruleRecipients(c, v, item);
  if (rule.to.length) return { to: rule.to, cc: list.cc, via: 'rule', rule: rule.rule, groups: [] };
  return { to: [], cc: [], via: 'none', groups: [] };
}

// ---- people picker (account panel) ----
const pickerCache = new WeakMap();
// One entry per normalised e-mail: directory first, then list rows (count = accounts), then tool people.
// Name: directory, else the most frequent list name, else the tool person.
export function pickerPeople(c, v) {
  if (!v || typeof v !== 'object') return [];
  const hit = pickerCache.get(v);
  if (hit && hit.c === c) return hit.out;
  const byEmail = new Map(), out = [];
  const add = e => { byEmail.set(e.email, e); out.push(e); };
  for (const p of directoryOf(v).values()) {
    const email = normEmail(p.email);
    if (!emailOk(email) || byEmail.has(email)) continue;
    add({ email, name: p.name || email, gpn: p.gpn, rank: p.rank, division: p.division, from: 'directory' });
  }
  const lists = new Map();
  for (const r of v.recipients || []) {
    const email = normEmail(r.email);
    if (!emailOk(email)) continue;
    const l = lists.get(email) || { accounts: new Set(), names: new Map() };
    l.accounts.add(r.accountKey);
    if (r.person) l.names.set(r.person, (l.names.get(r.person) || 0) + 1);
    lists.set(email, l);
  }
  for (const [email, l] of lists) {
    const top = [...l.names.entries()].sort((a, b) => b[1] - a[1])[0];
    const cur = byEmail.get(email);
    if (cur) { cur.count = l.accounts.size; continue; }
    add({ email, name: top ? top[0] : email, from: 'list', count: l.accounts.size });
  }
  for (const p of Object.values((c && c.people) || {})) {
    const email = normEmail(p.email);
    if (emailOk(email) && !byEmail.has(email)) add({ email, name: p.name || email, from: 'person' });
  }
  for (const g of Object.values((c && c.groups) || {})) out.push({ group: g.id, name: g.name, count: (g.members || []).length, from: 'group' });
  pickerCache.set(v, { c, out });
  return out;
}

// Case-insensitive substring on name, e-mail and GPN; groups first, then name-prefix matches, then by name (code-point order).
export function searchPeople(entries, query, limit = 8) {
  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (q.length < 2) return [];
  const hits = (entries || []).filter(e => [e.name, e.email, e.gpn].some(f => String(f == null ? '' : f).toLowerCase().includes(q)));
  const pre = e => (String(e.name || '').toLowerCase().startsWith(q) ? 0 : 1);
  const grp = e => (e.group ? 0 : 1);
  hits.sort((a, b) => grp(a) - grp(b) || pre(a) - pre(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return hits.slice(0, limit);
}

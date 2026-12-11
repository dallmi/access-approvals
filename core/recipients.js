// Reminder recipients per account. Pure: no DOM, no I/O, no clock.
// Precedence, first level that yields a To recipient wins (the levels never merge):
// set by hand -> recipient list -> rule (HR directory) -> nobody (the digest routes to the team mailbox).
import { norm, normEmail } from './util.js';
import { gpnKey, directoryOf } from './directory.js';

const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
// Stored overrides keep valid addresses (normalised) and groups; anything else is dropped.
export function cleanRecipientEntries(to) {
  const out = [];
  for (const x of Array.isArray(to) ? to : []) {
    if (x && typeof x.group === 'string' && x.group.trim()) out.push({ group: x.group.trim() });
    else if (x && emailOk(normEmail(x.email))) out.push({ name: String(x.name || '').trim(), email: normEmail(x.email) });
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

const accountPart = k => String(k || '').split('|')[0];

// The list level only: the most specific level with rows (sourceRef, account(+platform), safe) counts.
export function listRecipientsFor(v, item) {
  const rows = (v && v.recipients) || [];
  const ref = norm(item.sourceRef), safe = norm(item.safe);
  const byRef = ref ? rows.filter(r => norm(r.sourceRef) === ref) : [];
  const byAccount = rows.filter(r => r.accountKey && accountPart(r.accountKey) === accountPart(item.accountKey) && (!r.platform || r.accountKey === item.accountKey));
  const bySafe = safe ? rows.filter(r => norm(r.safe) === safe) : [];
  const hit = byRef.length ? byRef : byAccount.length ? byAccount : bySafe;
  const pick = role => uniqueByEmail(hit.filter(r => r.role === role).map(r => ({ name: r.person, email: r.email })));
  return { to: pick('To'), cc: pick('CC') };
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
// Groups (Task 8) are not wired yet.
const expandEntries = entries => uniqueByEmail(entries.filter(x => x.email));

export function resolveRecipients(c, v, item) {
  const list = listRecipientsFor(v, item);
  const hand = c && c.recipientOverrides ? c.recipientOverrides[item.accountKey] : null;
  if (hand) return { to: expandEntries(hand.to), cc: list.cc, via: 'hand', setBy: hand.by, setAt: hand.at };
  if (list.to.length) return { to: list.to, cc: list.cc, via: 'list' };
  const rule = ruleRecipients(c, v, item);
  if (rule.to.length) return { to: rule.to, cc: list.cc, via: 'rule', rule: rule.rule };
  return { to: [], cc: [], via: 'none' };
}

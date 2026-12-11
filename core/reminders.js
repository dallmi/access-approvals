// Password-rotation reminders (plan 5, stage 1): the block the weekly flow reads from the digest.
// Team mode: one mail to the team's shared mailbox, grouped by vault safe.
// Person mode: one mail per person (resolved recipients), team mailbox in CC; accounts nobody owns go to the team.
// Test switch (reminderTestRecipient, fail closed): any non-empty value redirects every mail to that address only.
// Pure: time comes in as `now`.
import { addDays, codeOrder, isoTime, list, normEmail } from './util.js';
import { resolveRecipients } from './recipients.js';

const reminderAccount = it => ({
  key: it.key, account: it.accountName, platform: it.platform || '', safe: String(it.safe || '').trim() || null,
  nextDue: it.due, daysLeft: it.daysLeft, status: String(it.status == null ? '' : it.status).trim(), statusRaw: String(it.status == null ? '' : it.status)
});
const who = r => r.name || r.email;
const uniqueEmails = emails => { const seen = new Set(); return emails.filter(e => e && !seen.has(e) && seen.add(e)); };
const byDue = (a, b) => codeOrder(a.nextDue, b.nextDue) || codeOrder(a.account, b.account);

export function rotationReminders(c, v, now) {
  const s = c.settings;
  const leadDays = Number(s.reminderLeadDays), maxAge = Number(s.reminderMaxImportAgeDays);
  const maxImportAgeDays = Number.isFinite(maxAge) ? maxAge : 14;
  // stage 1: every source of kind rotation feeds the reminders
  const feedingSources = v.sources.filter(x => x.src.kind === 'rotation').map(x => {
    const lastImport = x.latest ? x.latest.importedAt : '';
    // an unreadable import time gives no freshness date (never 'NaN-NaN-NaN'): the block then holds
    return { name: x.src.name, kind: x.src.kind, lastImport, freshUntil: lastImport && !isNaN(Date.parse(lastImport)) ? addDays(isoTime(lastImport).slice(0, 10), maxImportAgeDays) : null };
  });
  const fresh = feedingSources.map(x => x.freshUntil);
  const freshUntil = feedingSources.length && fresh.every(Boolean) ? fresh.reduce((a, b) => (b < a ? b : a)) : null;
  const testRecipient = String(s.reminderTestRecipient == null ? '' : s.reminderTestRecipient).trim() || null;
  const test = testRecipient !== null;
  const teamMailbox = list(s.reminderTeamMailbox);
  const realTeamTo = teamMailbox.length ? teamMailbox : Object.values(c.people || {}).map(p => p.email).filter(Boolean);
  // fail closed: a test value that is not exactly one e-mail address mails nobody (the flow run fails at the mail action)
  const testTo = test && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(testRecipient) ? [testRecipient] : [];
  const team = { to: test ? testTo : realTeamTo, cc: [], subjectPrefix: test ? '[TEST] ' : '', wouldGoTo: test ? realTeamTo.join(', ') : '' };

  const items = v.rotations.filter(it => it.due).map(it => {
    const r = resolveRecipients(c, v, it);
    return { safe: String(it.safe || '').trim() || null, r, a: { ...reminderAccount(it), to: r.to.map(who), via: r.via } };
  });
  const coverage = { accounts: items.length, byHand: 0, byList: 0, byRule: 0, none: 0 };
  items.forEach(x => { const lvl = x.r.via === 'none' || !x.r.to.length ? 'none' : { hand: 'byHand', list: 'byList', rule: 'byRule' }[x.r.via]; coverage[lvl]++; });

  const mode = s.reminderRecipients === 'person' ? 'person' : 'team';
  let groups;
  if (mode === 'person') groups = personGroups(items, { team, teamMailbox, test, testTo });
  else {
    const safes = [...new Set(items.map(x => x.safe).filter(Boolean))].sort(codeOrder);
    if (items.some(x => !x.safe)) safes.push(null);
    groups = safes.map(safe => ({ safe, community: null, to: [], noAdmins: false, accounts: items.filter(x => x.safe === safe).map(x => x.a).sort(byDue) }));
  }
  return {
    mode, leadDays: Number.isFinite(leadDays) ? leadDays : 30, maxImportAgeDays,
    teamMailbox, test, testRecipient, team, coverage,
    freshUntil, feedingSources, groups,
    accounts: groups.flatMap(g => g.accounts)
  };
}

// One group per To e-mail (sorted), then the no-recipient group for the team. An account with two people is in both groups.
function personGroups(items, { team, teamMailbox, test, testTo }) {
  const people = new Map(), none = [];
  items.forEach(x => {
    if (!x.r.to.length) { none.push({ ...x.a, alsoTo: [] }); return; }
    x.r.to.forEach(p => {
      const key = normEmail(p.email);
      const g = people.get(key) || { key, toName: '', ccRows: [], accounts: [] };
      if (!g.toName && p.name) g.toName = p.name;
      g.ccRows.push(...x.r.cc.map(r => r.email));
      g.accounts.push({ ...x.a, alsoTo: x.r.to.filter(o => normEmail(o.email) !== key).map(who) });
      people.set(key, g);
    });
  });
  const wouldGo = (to, cc) => to.join(', ') + (cc.length ? ' · cc ' + cc.join(', ') : '');
  const out = [...people.values()].sort((a, b) => codeOrder(a.key, b.key)).map(g => {
    const cc = uniqueEmails([...teamMailbox.map(normEmail), ...g.ccRows.map(normEmail)]).filter(e => e !== g.key);
    return {
      key: g.key, toName: g.toName || g.key, to: test ? testTo : [g.key], cc: test ? [] : cc,
      kind: test ? 'test' : 'person', noRecipient: false, subjectPrefix: team.subjectPrefix,
      wouldGoTo: test ? wouldGo([g.key], cc) : '', accounts: g.accounts.sort(byDue)
    };
  });
  if (none.length) out.push({
    key: '__none__', toName: '', to: team.to, cc: [], kind: test ? 'test' : 'no-recipient', noRecipient: true,
    subjectPrefix: team.subjectPrefix, wouldGoTo: team.wouldGoTo, accounts: none.sort(byDue)
  });
  return out;
}

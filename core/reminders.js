// Password-rotation reminders (plan 5, stage 1): the block the weekly flow reads from the digest.
// Team mode: one mail to the team's shared mailbox, grouped by vault safe. Pure: time comes in as `now`.
import { addDays, codeOrder, isoTime, list } from './util.js';

const reminderAccount = it => ({
  key: it.key, account: it.accountName, platform: it.platform || '', safe: String(it.safe || '').trim() || null,
  nextDue: it.due, daysLeft: it.daysLeft, status: String(it.status == null ? '' : it.status).trim(), statusRaw: String(it.status == null ? '' : it.status)
});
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
  const items = v.rotations.filter(it => it.due).map(it => ({ safe: String(it.safe || '').trim() || null, a: reminderAccount(it) }));
  const safes = [...new Set(items.map(x => x.safe).filter(Boolean))].sort(codeOrder);
  if (items.some(x => !x.safe)) safes.push(null);
  const groups = safes.map(safe => ({
    safe, community: null, to: [], noAdmins: false,
    accounts: items.filter(x => x.safe === safe).map(x => x.a).sort(byDue)
  }));
  return {
    mode: s.reminderRecipients === 'community' ? 'community' : 'team',
    leadDays: Number.isFinite(leadDays) ? leadDays : 30, maxImportAgeDays,
    teamMailbox: list(s.reminderTeamMailbox),
    freshUntil, feedingSources, groups,
    accounts: groups.flatMap(g => g.accounts)
  };
}

// Escalation of overdue passwords (use case 1): a second mail beside the weekly reminder, to somebody above.
// Level 2: the password is overdue -> the line manager of the responsible person (per-person mode; the manager
//          comes from the HR directory), the person and the team mailbox in copy.
// Level 3: overdue for reminderLevel3Days or more -> the head of team (reminderHeadOfTeam), team mailbox in copy.
// Off unless reminderEscalation is 'on'. The digest only says who would be written to about which accounts; the
// flow recomputes the days from the due date on the day it runs and keeps the accounts with
// `Days left <= maxDaysLeft` of each group. Test switch (reminderTestRecipient): every mail goes to that address only.
// Pure: no DOM, no I/O; time comes in as `now`.
import { codeOrder, list, normEmail, EMAIL_RE } from './util.js';
import { gpnKey, directoryOf } from './directory.js';
import { resolveRecipients } from './recipients.js';

const uniqueOnce = a => { const seen = new Set(); return a.filter(x => x && !seen.has(x) && seen.add(x)); };
const nameOrMail = p => p.name || p.email;

// The line manager of a person, by the person's e-mail: { name, email } or null.
export function lineManagerOf(v, email) {
  const dir = directoryOf(v), mail = normEmail(email);
  const p = mail ? [...dir.values()].find(x => normEmail(x.email) === mail) : null;
  const m = p && p.lineManagerGpn ? dir.get(gpnKey(p.lineManagerGpn)) : null;
  return m && EMAIL_RE.test(normEmail(m.email)) ? { name: m.name || m.email, email: normEmail(m.email) } : null;
}

export const escalationSettings = c => {
  const s = (c && c.settings) || {}, l3 = Number(s.reminderLevel3Days);
  return { on: s.reminderEscalation === 'on', level3Days: Number.isFinite(l3) && l3 >= 1 ? Math.round(l3) : 14,
    headOfTeam: uniqueOnce(list(s.reminderHeadOfTeam).map(normEmail).filter(e => EMAIL_RE.test(e))), person: s.reminderRecipients === 'person' };
};

// The level a mail on `daysOverdue` days past the due date has (1 = the plain reminder).
export function escalationLevel(c, daysOverdue, hasManager) {
  const e = escalationSettings(c);
  if (!e.on || !(daysOverdue >= 1)) return 1;
  if (e.headOfTeam.length && daysOverdue >= e.level3Days) return 3;
  return e.person && hasManager ? 2 : 1;
}

export function rotationEscalation(c, v, now) {
  const e = escalationSettings(c), out = { on: e.on, level3Days: e.level3Days, headOfTeam: e.headOfTeam, groups: [] };
  if (!e.on) return out;
  const s = c.settings, testRecipient = String(s.reminderTestRecipient == null ? '' : s.reminderTestRecipient).trim() || null, test = testRecipient !== null;
  const testTo = test && EMAIL_RE.test(testRecipient) ? [testRecipient] : [];   // fail closed, as in the reminders
  const teamMailbox = uniqueOnce(list(s.reminderTeamMailbox).map(normEmail).filter(x => EMAIL_RE.test(x)));
  const account = (it, r) => ({ key: it.key, account: it.accountName, platform: it.platform || '', safe: String(it.safe || '').trim() || null,
    nextDue: it.due, status: String(it.status == null ? '' : it.status).trim(), responsible: r.to.map(nameOrMail).join(', ') });
  const byDue = (a, b) => codeOrder(a.nextDue, b.nextDue) || codeOrder(a.account, b.account);
  const wouldGo = (to, cc) => to.join(', ') + (cc.length ? ' · cc ' + cc.join(', ') : '');
  const group = (level, key, to, cc, o) => ({ level, key, maxDaysLeft: level === 3 ? -e.level3Days : -1,
    to: test ? testTo : to, cc: test ? [] : cc, kind: test ? 'test' : 'escalation', subjectPrefix: test ? '[TEST] ' : '',
    wouldGoTo: test ? wouldGo(to, cc) : '', ...o, accounts: o.accounts.sort(byDue) });
  const items = v.rotations.filter(it => it.due).map(it => ({ it, r: resolveRecipients(c, v, it) }));
  if (e.person) {
    const groups = new Map();
    items.forEach(({ it, r }) => r.to.forEach(p => {
      const m = lineManagerOf(v, p.email), mail = normEmail(p.email);
      if (!m || m.email === mail) return;
      const key = m.email + '|' + mail, g = groups.get(key) || { toName: m.name, about: nameOrMail(p), manager: m.email, person: mail, accounts: [] };
      g.accounts.push(account(it, r)); groups.set(key, g);
    }));
    [...groups.entries()].sort((a, b) => codeOrder(a[0], b[0])).forEach(([key, g]) => out.groups.push(group(2, key, [g.manager], uniqueOnce([g.person, ...teamMailbox]).filter(x => x !== g.manager), {
      toName: g.toName, about: g.about, accounts: g.accounts,
      intro: `The passwords of these social-media accounts are overdue. ${g.about} looks after them and has been reminded every Monday. Please make sure they are changed in the vault.`
    })));
  }
  if (e.headOfTeam.length && items.length) out.groups.push(group(3, 'head-of-team', e.headOfTeam, teamMailbox.filter(x => !e.headOfTeam.includes(x)), {
    toName: '', about: '', accounts: items.map(x => account(x.it, x.r)),
    intro: `The passwords of these social-media accounts have been overdue for ${e.level3Days} days or more, although reminders went out every Monday. Please help to get them changed in the vault.`
  }));
  return out;
}

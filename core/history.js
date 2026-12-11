// Password-rotation history (use case 1): what the team can show for every account.
// Per rotation item: the due dates it went through ("cycles"), when a new password was seen in an export, and the
// reminders the flow logged for each due date. Built from the imports of the rotation sources and the send log.
// Pure: no DOM, no I/O; time comes in as `now`.
import { addDays, codeOrder, isoDate, isoTime, list, toDate, DAY } from './util.js';
import { itemKey, recordList, rotationDays } from './access.js';

// The weekly run of the reminder flow (power-automate/definitions/rotation-reminder.json): Monday, 08:00.
export const REMINDER_WEEKDAY = 1, REMINDER_HOUR = 8;

const dayOf = ts => isoTime(ts).slice(0, 10);
const dueOf = (c, r) => r.nextDue || (r.lastRotated ? addDays(r.lastRotated, rotationDays(c, r.platform)) : null);
export const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / DAY);
// the first weekly run on or after a day
export const runOnOrAfter = day => addDays(day, (REMINDER_WEEKDAY - toDate(day).getDay() + 7) % 7);
// the first run that reminds for a due date: the first weekly run inside the lead time
export const firstRunFor = (due, leadDays) => runOnOrAfter(addDays(due, -leadDays));

// A new password: a later last-rotation date; without that column, a later due date.
const rotated = (cur, r, due) => (r.lastRotated && cur.lastRotated ? r.lastRotated > cur.lastRotated : !!(due && cur.due && due > cur.due));

// Map: item key -> cycles, oldest first. A cycle is one due date:
// { due, lastRotated, firstSeenAt, rotatedOn, seenAt, reminders: [{ at, day, to, cc, kinds, byHand }], held: [day] }.
// `rotatedOn` is the new last-rotation date (the import day when the export has none); `seenAt` the import that showed it.
export function rotationHistory(c, v) {
  const out = new Map();
  for (const x of (v && v.sources) || []) {
    if (x.src.kind !== 'rotation') continue;
    for (const imp of x.imports || []) {
      const at = isoTime(imp.importedAt);
      for (const r of recordList(imp)) {
        const key = itemKey(c, x.src, r), due = dueOf(c, r), cycles = out.get(key) || [], cur = cycles[cycles.length - 1];
        const fresh = () => ({ due, lastRotated: r.lastRotated || null, firstSeenAt: at, rotatedOn: null, seenAt: null, reminders: [], held: [] });
        if (!cur) cycles.push(fresh());
        else if (rotated(cur, r, due)) {
          cur.rotatedOn = r.lastRotated && r.lastRotated !== cur.lastRotated ? r.lastRotated : at.slice(0, 10);
          cur.seenAt = at; cycles.push(fresh());
        } else if (due) cur.due = due;   // a corrected date or a changed interval: the same password
        out.set(key, cycles);
      }
    }
  }
  const lead = Number(c.settings.reminderLeadDays), leadDays = Number.isFinite(lead) ? lead : 30;
  const open = (cy, at) => cy.firstSeenAt <= at && (!cy.seenAt || at < cy.seenAt);
  for (const r of [...(c.reminders || [])].sort((a, b) => codeOrder(isoTime(a.at), isoTime(b.at)))) {
    const at = isoTime(r.at), day = at.slice(0, 10);
    if (r.kind === 'test') continue;   // a test mail reached nobody real
    if (r.kind === 'held') {
      // a held week concerns every password that was inside its lead time and not rotated yet
      out.forEach(cycles => { const cy = cycles.find(x => open(x, at)); if (cy && cy.due && day >= addDays(cy.due, -leadDays) && !cy.held.includes(day)) cy.held.push(day); });
      continue;
    }
    for (const key of list(r.itemKeys)) {
      const cycles = out.get(String(key)); if (!cycles) continue;
      // the due date that was open when the mail went out; a mail from before the first import belongs to the first one
      const cy = cycles.find(x => !x.seenAt || at < x.seenAt) || cycles[cycles.length - 1];
      let e = cy.reminders.find(x => x.day === day);   // one run can log several mails for an account (one per person)
      if (!e) { e = { at, day, to: [], cc: [], kinds: [], byHand: false }; cy.reminders.push(e); }
      list(r.to).forEach(t => { if (!e.to.includes(t)) e.to.push(t); });
      list(r.cc).forEach(t => { if (!e.cc.includes(t) && !e.to.includes(t)) e.cc.push(t); });
      if (r.kind && !e.kinds.includes(r.kind)) e.kinds.push(r.kind);
      if (r.kind === 'manual') e.byHand = true;
    }
  }
  return out;
}

// The day of the next weekly run. On the run's weekday it is today until the run's hour has passed or a mail was logged.
export function nextRun(c, now) {
  const today = isoDate(now), add = (REMINDER_WEEKDAY - toDate(today).getDay() + 7) % 7;
  const ran = (c.reminders || []).some(r => dayOf(r.at) === today) || now.getHours() > REMINDER_HOUR;
  return addDays(today, add === 0 && ran ? 7 : add);
}

// What the weekly flow does next for an item: { date, n, first, held }.
// `held`: the next run would hold the reminders because the exports will be too old by then (freshUntil of the digest).
export function nextReminder(c, it, cycles, now, freshUntil) {
  if (!it || !it.due) return null;
  const lead = Number(c.settings.reminderLeadDays), run = nextRun(c, now), first = firstRunFor(it.due, Number.isFinite(lead) ? lead : 30);
  const date = first > run ? first : run, cy = cycles && cycles[cycles.length - 1], n = cy ? cy.reminders.length : 0;
  return { date, n: n + 1, first: n === 0, held: date === run && !(freshUntil && freshUntil >= run) };
}

// The audit view: one row per due date that fell into [from, to] and is not in the future.
// daysBefore: how long before the due date the first reminder went out. onSchedule: it went out with the first weekly
// run inside the lead time (null when the tool did not hold the account yet at that time).
export function auditRows(c, v, hist, from, to, now) {
  const today = isoDate(now), end = to < today ? to : today, rows = [];
  const lead = Number(c.settings.reminderLeadDays), leadDays = Number.isFinite(lead) ? lead : 30;
  for (const it of (v && v.rotations) || []) {
    (hist.get(it.key) || []).forEach((cy, cycle) => {
      if (!cy.due || cy.due < from || cy.due > end) return;
      const f = cy.reminders[0], firstRun = firstRunFor(cy.due, leadDays), tracked = cy.firstSeenAt.slice(0, 10) <= firstRun;
      rows.push({
        key: it.key, cycle, due: cy.due, firstReminder: f ? f.day : null, daysBefore: f ? daysBetween(f.day, cy.due) : null,
        onSchedule: tracked ? !!f && f.day <= firstRun : null, reminders: cy.reminders.length, held: cy.held.length,
        rotatedOn: cy.rotatedOn, daysEarly: cy.rotatedOn ? daysBetween(cy.rotatedOn, cy.due) : null,
        daysOverdue: cy.rotatedOn ? null : daysBetween(cy.due, today)
      });
    });
  }
  return rows.sort((a, b) => codeOrder(a.due, b.due) || codeOrder(a.key, b.key));
}

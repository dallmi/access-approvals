// The send log of the reminder flows that read the exports folder (power-automate/ERINNERUNGEN-AUS-EXPORTEN.md):
// state/password-reminder-log.json (live) and state/password-reminder-log-test.json (test). The flows write it;
// the tool only reads it and adds its runs to the reminders it shows (overview, record, audit report).
// Pure: no DOM, no I/O.
import { addDays, isoDate, isoTime, list, norm } from './util.js';
import { itemKey, recordList } from './access.js';

// A run of the flow: { at, kind, entries: [{ to, cc, accounts: [{ key, due, safe?, account? }] }] }.
// kind: reminder (one mail to an Access Admin), team (accounts without an admin), held, test (the overview of a
// test run: its entries are the mails that would have gone out), gaps and sample (no reminder: left out).
const REMINDER_KINDS = ['reminder', 'team', 'test'];

// Safe and account of a log entry: written since script version 4; older entries only have key = "SAFE/NAME".
const safeOf = a => String(a.safe || String(a.key || '').split('/')[0] || '');

/** The rotation items of the tool, findable by safe and account, and by safe alone when the safe has one account. */
function itemIndex(c, v) {
  const byAccount = new Map(), bySafe = new Map();
  for (const x of (v && v.sources) || []) {
    if (x.src.kind !== 'rotation') continue;
    for (const imp of x.imports || []) {
      for (const r of recordList(imp)) {
        if (!r.safe) continue;
        const key = itemKey(c, x.src, r), safe = norm(r.safe);
        byAccount.set(safe + '|' + norm(r.account), key);
        const keys = bySafe.get(safe) || new Set();
        keys.add(key);
        bySafe.set(safe, keys);
      }
    }
  }
  return { byAccount, bySafe };
}

function keyOf(index, a) {
  const safe = norm(safeOf(a));
  if (a.account != null) { const k = index.byAccount.get(safe + '|' + norm(a.account)); if (k) return k; }
  const keys = index.bySafe.get(safe);
  return keys && keys.size === 1 ? [...keys][0] : null;
}

/**
 * Adds the runs of the flow log to c.reminders and c.lastReminded. `test` runs come in only when showTests is set:
 * then they count like sent mails, so the tool shows what live would look like; each carries test: true.
 * Returns what was read: { runs, tests, last, lastTest, reminders, unmatched: [safe/account] }.
 */
export function applyFlowLog(c, v, log, showTests) {
  const out = { runs: 0, tests: 0, last: null, lastTest: null, reminders: 0, unmatched: [], stages: null, sent: {}, admins: null, adminsAsOf: null, adminsAt: null };
  if (!log) return out;
  const index = itemIndex(c, v), missing = new Set();
  // who each account's reminders go to, as the flow joined them on its last run (state/access-admins.json)
  if (log.admins && Array.isArray(log.admins.accounts)) {
    out.admins = {}; out.adminsAsOf = log.admins.asOf || null; out.adminsAt = log.admins.at || null;
    for (const a of log.admins.accounts) {
      const k = a && keyOf(index, a);
      if (k) out.admins[k] = list(a.admins).filter(x => x && x.email).map(x => ({ email: String(x.email).toLowerCase(), name: String(x.name || '') }));
    }
  }
  const add = (runs, test) => {
    for (const run of Array.isArray(runs) ? runs : []) {
      if (!run || typeof run !== 'object' || !run.at) continue;
      const at = isoTime(run.at);
      if (test) { out.tests++; if (!out.lastTest || at > out.lastTest) out.lastTest = at; }
      else { out.runs++; if (!out.last || at > out.last) out.last = at; }
      if (test && !showTests) continue;
      if (Array.isArray(run.stages) && run.stages.length) out.stages = run.stages.map(Number).filter(n => n > 0);
      if (run.kind === 'held') { c.reminders.push({ at, kind: 'held', group: null, to: [], cc: [], itemKeys: [], eventId: 'flowlog:' + at, flow: true, test }); continue; }
      if (!REMINDER_KINDS.includes(run.kind)) continue;
      list(run.entries).forEach((e, i) => {
        const keys = [];
        list(e && e.accounts).forEach(a => {
          if (a && /^gap:/.test(String(a.key || ''))) return;   // the gap mail's entries name gaps, not accounts
          const k = keyOf(index, a || {});
          if (k) {
            if (!keys.includes(k)) keys.push(k);
            // what the flow sent per account and due date: the stages, and the last mail after the due date
            const s = out.sent[k + '|' + (a.due || '')] = out.sent[k + '|' + (a.due || '')] || { stages: [], lastOverdue: null };
            if (a.stage === 'overdue') { if (!s.lastOverdue || s.lastOverdue < at) s.lastOverdue = at; }
            else if (a.stage && !s.stages.includes(String(a.stage))) s.stages.push(String(a.stage));
          } else missing.add(safeOf(a || {}) + (a && a.account ? ' / ' + a.account : ''));
        });
        if (!keys.length) return;
        c.reminders.push({ at, kind: 'flow', group: null, to: list(e.to).map(String), cc: e.cc ? list(e.cc).map(String) : [], itemKeys: keys,
          eventId: 'flowlog:' + at + ':' + i, level: null, requestEventId: null, flow: true, test });
        out.reminders++;
        keys.forEach(k => { if (!c.lastReminded[k] || c.lastReminded[k] < at) c.lastReminded[k] = at; });
      });
    }
  };
  add(log.live, false);
  add(log.test, true);
  out.unmatched = [...missing].sort();
  return out;
}

// ------------------------------------------------------------------ what the flow will do next
// The same rule as the Office Script (power-automate/office-scripts/read-export.ts, "reminder stages"): one mail per
// stage, `days` before the due date, on a weekend the Friday before; after the due date once a week. The flow runs on
// weekdays at 08:00 (W. Europe).
export const FLOW_STAGES = [28, 14, 7], FLOW_HOUR = 8;
const weekday = day => new Date(day + 'T00:00:00Z').getUTCDay();
export function stageDay(due, days) {
  const d = addDays(due, -days), w = weekday(d);
  return w === 6 ? addDays(d, -1) : w === 0 ? addDays(d, -2) : d;
}
// the first weekday run on or after `day` (today only while 08:00 has not passed)
export function flowRunOnOrAfter(day, now) {
  let d = day;
  if (d === isoDate(now) && now.getHours() >= FLOW_HOUR) d = addDays(d, 1);
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
  return d;
}
const weeksOrDays = n => (n % 7 === 0 ? `${n / 7}-week` : `${n}-day`);
/** The next mail of the flow for a rotation item: { date, n, first, held, stage, label }, or null without a due date. */
export function flowNextReminder(info, it, cycles, now) {
  if (!it || !it.due) return null;
  const stages = [...((info && info.stages) || FLOW_STAGES)].sort((a, b) => b - a), today = isoDate(now);
  const sent = (info && info.sent && info.sent[it.key + '|' + it.due]) || { stages: [], lastOverdue: null };
  const cy = cycles && cycles[cycles.length - 1], n = cy ? cy.reminders.length : 0;
  const make = (day, stage, label) => ({ date: flowRunOnOrAfter(day < today ? today : day, now), n: n + 1, first: n === 0, held: false, stage, label });
  if (today > it.due) {
    const last = sent.lastOverdue ? isoTime(sent.lastOverdue).slice(0, 10) : null;
    return make(last ? addDays(last, 7) : addDays(it.due, 1), 'overdue', 'weekly reminder (overdue)');
  }
  const reached = stages.filter(s => today >= stageDay(it.due, s)), current = reached.length ? Math.min(...reached) : null;
  if (current != null && !sent.stages.includes(String(current))) return make(today, String(current), weeksOrDays(current) + ' reminder');
  const next = stages.filter(s => current == null || s < current).map(s => [s, stageDay(it.due, s)]).filter(([, d]) => d > today).sort((a, b) => (a[1] < b[1] ? -1 : 1))[0];
  return next ? make(next[1], String(next[0]), weeksOrDays(next[0]) + ' reminder') : make(addDays(it.due, 1), 'overdue', 'weekly reminder (overdue)');
}

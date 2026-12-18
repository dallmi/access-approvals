// The send log of the reminder flows that read the exports folder (power-automate/ERINNERUNGEN-AUS-EXPORTEN.md):
// state/password-reminder-log.json (live) and state/password-reminder-log-test.json (test). The flows write it;
// the tool only reads it and adds its runs to the reminders it shows (overview, record, audit report).
// Pure: no DOM, no I/O.
import { isoTime, list, norm } from './util.js';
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
  const out = { runs: 0, tests: 0, last: null, lastTest: null, reminders: 0, unmatched: [] };
  if (!log) return out;
  const index = itemIndex(c, v), missing = new Set();
  const add = (runs, test) => {
    for (const run of Array.isArray(runs) ? runs : []) {
      if (!run || typeof run !== 'object' || !run.at) continue;
      const at = isoTime(run.at);
      if (test) { out.tests++; if (!out.lastTest || at > out.lastTest) out.lastTest = at; }
      else { out.runs++; if (!out.last || at > out.last) out.last = at; }
      if (test && !showTests) continue;
      if (run.kind === 'held') { c.reminders.push({ at, kind: 'held', group: null, to: [], cc: [], itemKeys: [], eventId: 'flowlog:' + at, flow: true, test }); continue; }
      if (!REMINDER_KINDS.includes(run.kind)) continue;
      list(run.entries).forEach((e, i) => {
        const keys = [];
        list(e && e.accounts).forEach(a => {
          if (a && /^gap:/.test(String(a.key || ''))) return;   // the gap mail's entries name gaps, not accounts
          const k = keyOf(index, a || {});
          if (k) { if (!keys.includes(k)) keys.push(k); } else missing.add(safeOf(a || {}) + (a && a.account ? ' / ' + a.account : ''));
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

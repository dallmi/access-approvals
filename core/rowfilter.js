// Row filter per source: keep only the rows of one team from a global export. Pure: no DOM, no clock.
// A filter is a list of conditions { column, op, value }; every condition must hold (AND).
import { norm } from './util.js';

export const FILTER_OPS = ['equals', 'not', 'prefix', 'contains', 'is-true', 'is-false'];
const RF_TRUE = ['true', 'wahr', 'yes', 'ja', '1', 'x'];
const RF_FALSE = ['false', 'falsch', 'no', 'nein', '0', ''];
// A condition with a blank column is kept: it counts as a missing column, so it can never let every row through.
const rfActive = filter => (Array.isArray(filter) ? filter : []).filter(c => c);

function rfMatch(op, cell, value) {
  const c = norm(cell), v = norm(value);
  switch (op) {
    case 'equals': return c === v;
    case 'not': return c !== v;
    case 'prefix': return c.startsWith(v);
    case 'contains': return c.includes(v);
    case 'is-true': return RF_TRUE.includes(c);
    case 'is-false': return RF_FALSE.includes(c);
    default: return false;
  }
}

export function rowFilterCheck(filter, headers) {
  const have = new Set((headers || []).map(h => String(h == null ? '' : h).trim()));
  const missing = [];
  for (const c of rfActive(filter)) { const col = String(c.column == null ? '' : c.column).trim(); if (!have.has(col) && !missing.includes(col)) missing.push(col); }
  return { ok: !missing.length, missing };
}

export function applyRowFilter(filter, headers, rows) {
  const conds = rfActive(filter);
  const { missing } = rowFilterCheck(filter, headers);
  if (missing.length) return { kept: [], dropped: rows.length, missing };
  if (!conds.length) return { kept: rows.slice(), dropped: 0, missing: [] };
  const hs = (headers || []).map(h => String(h == null ? '' : h).trim());
  const tests = conds.map(c => ({ i: hs.indexOf(String(c.column == null ? '' : c.column).trim()), op: c.op, value: c.value }));
  const kept = rows.filter(row => tests.every(t => rfMatch(t.op, row[t.i], t.value)));
  return { kept, dropped: rows.length - kept.length, missing: [] };
}

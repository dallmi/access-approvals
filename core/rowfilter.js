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

// "starts with" / "contains" an empty value would keep every row: such a condition is incomplete and blocks too.
const RF_NEEDS_VALUE = ['prefix', 'contains'];
export function rowFilterCheck(filter, headers) {
  const have = new Set((headers || []).map(h => String(h == null ? '' : h).trim()));
  const missing = [];
  let noValue = 0;
  for (const c of rfActive(filter)) {
    const col = String(c.column == null ? '' : c.column).trim();
    if (!have.has(col) && !missing.includes(col)) missing.push(col);
    if (RF_NEEDS_VALUE.includes(c.op) && !String(c.value == null ? '' : c.value).trim()) noValue++;
  }
  // noValue (number of conditions without a value) is only present when there are any
  return noValue ? { ok: false, missing, noValue } : { ok: !missing.length, missing };
}

export function applyRowFilter(filter, headers, rows) {
  const conds = rfActive(filter);
  const { ok, missing, noValue } = rowFilterCheck(filter, headers);
  if (!ok) return { kept: [], dropped: rows.length, missing, ...(noValue ? { noValue } : {}) };
  if (!conds.length) return { kept: rows.slice(), dropped: 0, missing: [] };
  const hs = (headers || []).map(h => String(h == null ? '' : h).trim());
  const tests = conds.map(c => ({ i: hs.indexOf(String(c.column == null ? '' : c.column).trim()), op: c.op, value: c.value }));
  const kept = rows.filter(row => tests.every(t => rfMatch(t.op, row[t.i], t.value)));
  return { kept, dropped: rows.length - kept.length, missing: [] };
}

// Power BI writes notes into the sheet itself: the filters that were set ("Applied filters: ...", below the data)
// and, when the row limit was hit, that rows were left out. A note is the only filled cell of its row.
const NOTE_FILTERS = /^\s*(applied filters|angewendete filter|angewandte filter)\b/i;
const NOTE_OMITTED = /omitted|truncated|exceed|ausgelassen|weggelassen|abgeschnitten|überschritten|überschreitet/i;
export function splitExportNotes(rows) {
  const filled = row => row.filter(x => String(x == null ? '' : x).trim());
  const out = { rows, filters: '', omitted: '' };
  if (!rows.some(r => filled(r).length > 1)) return out;   // a one-column table: every row is data
  out.rows = rows.filter(r => {
    const cells = filled(r);
    if (cells.length !== 1) return true;
    const text = String(cells[0]).trim(), isFilters = NOTE_FILTERS.test(text), isOmitted = NOTE_OMITTED.test(text);
    if (isFilters) out.filters = text;
    if (isOmitted) out.omitted = text;
    return !isFilters && !isOmitted;
  });
  return out;
}

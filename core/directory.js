import { isoTime } from './util.js';
// People directory (source kind `directory`, the monthly HR export). Pure: no DOM, no I/O, no clock.
// A GPN (personnel number) is digits only; the leading zeros are not significant.

// Trimmed, a trailing `.0` (spreadsheet number) removed, digits only, leading zeros stripped; anything else is ''.
export function gpnKey(v) {
  const s = String(v == null ? '' : v).trim().replace(/\.0$/, '');
  return /^\d+$/.test(s) ? s.replace(/^0+/, '') : '';
}

const directoryCache = new WeakMap();
// gpnKey -> person, from view.people. Of several sources the later import wins per GPN.
export function directoryOf(view) {
  if (!view || typeof view !== 'object') return new Map();
  let m = directoryCache.get(view);
  if (!m) {
    m = new Map();
    for (const p of view.people || []) {
      const cur = m.get(p.gpnKey);
      if (!cur || isoTime(p.importedAt) >= isoTime(cur.importedAt)) m.set(p.gpnKey, p);
    }
    directoryCache.set(view, m);
  }
  return m;
}

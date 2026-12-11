// Pure helpers: no DOM, no clock. Time comes in as `now: Date`.
export const DAY = 864e5;
export const DEFAULT_SETTINGS = { defaultRotationDays: 90, platformRotationDays: {}, dueSoonDays: 30, warnDays: 7, staleAfterDays: 7, requiredApprovals: 1, oldRequestDays: 7, approvalMode: 'tool', baselineDaysToDecision: null, reminderLeadDays: 30, reminderMaxImportAgeDays: 14, reminderTeamMailbox: '', reminderRecipients: 'team', reminderTestRecipient: '', reminderRule: 'off', reminderEscalation: 'off', reminderLevel3Days: 14, reminderHeadOfTeam: '', reminderSendNow: 'off' };
// Checked in this order: "awaiting approval" must count as pending, not approved.
export const STATUS_RULES = [
  ['pending', /\b(pending|awaiting|waiting|wartet|in (progress|review|bearbeitung|prüfung)|open|offen|requested|submitted|new|neu|draft|on hold)\b/],
  ['rejected', /\b(reject(ed)?|denied|declined|abgelehnt|refused)\b/],
  ['done', /\b(done|completed?|closed|erledigt|resolved|fulfill?ed|cancell?ed|storniert|abgeschlossen|revoked)\b/],
  ['approved', /\b(approved|genehmigt|granted|accepted|freigegeben|bewilligt)\b/]
];

export const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
export const hnorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
export const slug = s => (String(s || 'unknown').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)) || 'unknown';
export const hash = s => { let h = 5381; for (const c of String(s)) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return h.toString(36); };
export const isoDate = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const toDate = s => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + Number(n)); return isoDate(d); };
const startOfDay = now => { const d = new Date(now.getTime()); d.setHours(0, 0, 0, 0); return d; };
export const daysUntil = (s, now) => s ? Math.round((toDate(s) - startOfDay(now)) / DAY) : null;
export const daysSince = (isoTs, now) => Math.floor((now.getTime() - Date.parse(isoTs)) / DAY);
// Timestamps from different clocks (client `at`, stamp `created`, import `importedAt`) in one comparable form.
export const isoTime = s => { const t = Date.parse(s); return isNaN(t) ? String(s == null ? '' : s) : new Date(t).toISOString(); };
// Code-point order for strings (ids, ISO times): the same on every machine, unlike localeCompare.
export const codeOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const normEmail = s => String(s == null ? '' : s).trim().toLowerCase();
// Exactly one e-mail address: no spaces, no second @, and none of the separators or wrappers of an address list
// (; , < > quotes), so `me@example.com;anna` or `<me@example.com>` never pass as one address.
// one address: no separators or wrappers; an apostrophe is allowed before the @ (o'brien@...)
export const EMAIL_RE = /^[^@\s;,<>"]+@[^@\s;,<>"']+\.[^@\s;,<>"']+$/;
// Role column of a recipient list: cc / copy / kopie (any case) = CC, everything else = To.
export const roleOf = raw => (/^(cc|copy|kopie)$/i.test(String(raw == null ? '' : raw).trim()) ? 'CC' : 'To');
export const list = v => Array.isArray(v) ? v : String(v || '').split(',').map(x => x.trim()).filter(Boolean);

export function parseDate(raw, fmt) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const mk = (y, m, d) => { y = +y; if (y < 100) y += 2000; const dt = new Date(y, m - 1, +d); return dt.getMonth() === m - 1 && dt.getDate() === +d ? isoDate(dt) : null; };
  let m;
  if ((fmt === 'auto' || fmt === 'excel') && /^\d{4,5}(\.\d+)?$/.test(s)) {
    const n = +s;
    if (n > 20000 && n < 80000) { const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * DAY); return mk(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()); }
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return mk(m[1], +m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/))) return mk(m[3], +m[2], m[1]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) {
    const a = +m[1], b = +m[2];
    if (fmt === 'mdy' || (fmt === 'auto' && a <= 12 && b > 12)) return mk(m[3], a, b);
    return mk(m[3], b, a);
  }
  if (fmt === 'auto') { const t = Date.parse(s); if (!isNaN(t)) return isoDate(new Date(t)); }
  return null;
}
export function defaultStatus(raw) {
  const r = norm(raw);
  if (!r) return 'other';
  for (const [k, re] of STATUS_RULES) if (re.test(r)) return k;
  return 'other';
}

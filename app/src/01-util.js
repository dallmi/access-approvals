(() => {
'use strict';

/* =========================================================================
   Constants and helpers
   ========================================================================= */
const DAY = 864e5;
const DEFAULT_SETTINGS = { defaultRotationDays: 90, platformRotationDays: {}, dueSoonDays: 30, warnDays: 7, staleAfterDays: 7, requiredApprovals: 1, oldRequestDays: 7, approvalMode: 'tool' };
const DEFAULT_ROLES = [
  { id: 'r-lead', name: 'Social Media Lead', description: 'Approves everything for all platforms', requestTypes: ['*'], platforms: ['*'] },
  { id: 'r-sec', name: 'Security Officer', description: 'Approves all request types', requestTypes: ['*'], platforms: ['*'] },
  { id: 'r-comms', name: 'Communications Manager', description: 'New access and removals', requestTypes: ['New access', 'Removal'], platforms: ['*'] },
  { id: 'r-admin', name: 'Platform Admin', description: 'Credential rotations', requestTypes: ['Rotation'], platforms: ['*'] }
];
const KINDS = {
  rotation: { label: 'Rotations', single: 'Rotation', fields: [
    ['account', 'Account', 'text', ['account', 'accountname', 'handle', 'konto', 'username', 'profile', 'channel', 'page', 'name']],
    ['platform', 'Platform', 'text', ['platform', 'network', 'plattform', 'service', 'site', 'channeltype']],
    ['spokesperson', 'Spokesperson', 'text', ['spokesperson', 'speaker', 'sprecher', 'executive', 'person']],
    ['owner', 'Owner', 'text', ['owner', 'responsible', 'verantwortlich', 'custodian', 'assignee', 'manager']],
    ['lastRotated', 'Last rotated', 'date', ['lastrotated', 'lastrotation', 'passwordlastchanged', 'passwordlastset', 'lastchanged', 'lastreset', 'letzterotation', 'changed']],
    ['nextDue', 'Next due', 'date', ['nextdue', 'nextrotation', 'rotationdue', 'duedate', 'due', 'nachsterotation', 'naechsterotation', 'faellig', 'falligkeit', 'expires', 'expiry']],
    ['status', 'Status', 'text', ['status', 'state', 'zustand']],
    ['sourceRef', 'Source ID', 'text', ['objectid', 'id', 'ref', 'reference', 'key']]
  ]},
  request: { label: 'Requests', single: 'Request', fields: [
    ['requestId', 'Request ID', 'text', ['requestid', 'request', 'requestno', 'ticket', 'ticketid', 'number', 'id', 'antrag']],
    ['account', 'Account', 'text', ['targetaccount', 'account', 'accountname', 'handle', 'konto', 'profile', 'page', 'target']],
    ['platform', 'Platform', 'text', ['platform', 'network', 'plattform', 'service']],
    ['requestType', 'Request type', 'text', ['requesttype', 'type', 'category', 'action', 'art']],
    ['requestedFor', 'Requested for', 'text', ['requestedfor', 'beneficiary', 'user', 'for', 'person', 'empfanger']],
    ['requestedBy', 'Requested by', 'text', ['requestedby', 'requester', 'requestor', 'createdby', 'antragsteller']],
    ['requestedAt', 'Requested on', 'date', ['requestedat', 'requestedon', 'requestdate', 'created', 'createdon', 'submitted', 'opened', 'datum']],
    ['status', 'Status', 'status', ['status', 'state', 'approvalstatus', 'zustand']],
    ['approver', 'Current approver', 'text', ['currentapprover', 'approver', 'assignedto', 'genehmiger']],
    ['dueBy', 'Due by', 'date', ['dueby', 'duedate', 'due', 'deadline', 'sla']]
  ]},
  access: { label: 'Access', single: 'Access', fields: [
    ['person', 'Person', 'text', ['person', 'user', 'username', 'member', 'name', 'employee', 'mitarbeiter']],
    ['account', 'Account', 'text', ['account', 'accountname', 'handle', 'konto', 'profile', 'page', 'target']],
    ['platform', 'Platform', 'text', ['platform', 'network', 'plattform', 'service']],
    ['accessRole', 'Access role', 'text', ['role', 'accessrole', 'permission', 'accesslevel', 'rolle', 'level']],
    ['grantedAt', 'Granted on', 'date', ['grantedat', 'grantedon', 'granted', 'since', 'startdate', 'from', 'vergeben']],
    ['expiresAt', 'Expires on', 'date', ['expiresat', 'expireson', 'validuntil', 'expires', 'expiry', 'enddate', 'until', 'gultigbis', 'ablauf']],
    ['grantedBy', 'Granted by', 'text', ['grantedby', 'approvedby', 'approver']]
  ]}
};
const REQUIRED = { rotation: [['account'], ['lastRotated', 'nextDue']], request: [['account'], ['status']], access: [['person'], ['account']] };
// Checked in this order: "awaiting approval" must count as pending, not approved.
const STATUS_RULES = [
  ['pending', /\b(pending|awaiting|waiting|wartet|in (progress|review|bearbeitung|prüfung)|open|offen|requested|submitted|new|neu|draft|on hold)\b/],
  ['rejected', /\b(reject(ed)?|denied|declined|abgelehnt|refused)\b/],
  ['done', /\b(done|completed?|closed|erledigt|resolved|fulfill?ed|cancell?ed|storniert|abgeschlossen|revoked)\b/],
  ['approved', /\b(approved|genehmigt|granted|accepted|freigegeben|bewilligt)\b/]
];
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', done: 'Done', other: 'Other' };

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
const hnorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const slug = s => (String(s || 'unknown').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)) || 'unknown';
const hash = s => { let h = 5381; for (const c of String(s)) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return h.toString(36); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const isoDate = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const toDate = s => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + Number(n)); return isoDate(d); };
const daysUntil = s => s ? Math.round((toDate(s) - today()) / DAY) : null;
const daysSince = isoTs => Math.floor((Date.now() - Date.parse(isoTs)) / DAY);
const fmtDate = s => s ? toDate(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtTs = s => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const ago = s => { const d = daysSince(s); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };
const list = v => Array.isArray(v) ? v : String(v || '').split(',').map(x => x.trim()).filter(Boolean);

function parseDate(raw, fmt) {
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
function defaultStatus(raw) {
  const r = norm(raw);
  if (!r) return 'other';
  for (const [k, re] of STATUS_RULES) if (re.test(r)) return k;
  return 'other';
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2400); }
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function toCSV(rows) {
  const q = v => { const s = String(v == null ? '' : v); return /[",;\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n');
}


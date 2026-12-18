(() => {
'use strict';

/* =========================================================================
   Constants and helpers
   ========================================================================= */
const DEFAULT_ROLES = [
  { id: 'r-lead', name: 'Social Media Lead', description: 'Approves everything for all platforms', requestTypes: ['*'], platforms: ['*'] },
  { id: 'r-sec', name: 'Security Officer', description: 'Approves all request types', requestTypes: ['*'], platforms: ['*'] },
  { id: 'r-comms', name: 'Communications Manager', description: 'New access and removals', requestTypes: ['New access', 'Removal'], platforms: ['*'] },
  { id: 'r-admin', name: 'Platform Admin', description: 'Credential rotations', requestTypes: ['Rotation'], platforms: ['*'] }
];
const KINDS = {
  rotation: { label: 'Rotations', single: 'Rotation', fields: [
    ['account', 'Account', 'text', ['account', 'accountname', 'handle', 'konto', 'username', 'profile', 'channel', 'page', 'name']],
    ['platform', 'Platform', 'text', ['platform', 'network', 'plattform', 'service', 'site', 'channeltype', 'address']],
    ['spokesperson', 'Spokesperson', 'text', ['spokesperson', 'speaker', 'sprecher', 'executive', 'person']],
    ['owner', 'Owner', 'text', ['owner', 'responsible', 'verantwortlich', 'custodian', 'assignee', 'manager']],
    ['lastRotated', 'Last rotated', 'date', ['lastrotated', 'lastrotation', 'passwordlastchanged', 'passwordlastset', 'lastchanged', 'lastreset', 'letzterotation', 'changed']],
    ['nextDue', 'Next due', 'date', ['nextdue', 'rotationtargetdate', 'nextrotation', 'rotationdue', 'duedate', 'due', 'nachsterotation', 'naechsterotation', 'faellig', 'falligkeit', 'expires', 'expiry']],
    ['status', 'Status', 'text', ['status', 'state', 'zustand']],
    ['sourceRef', 'Source ID', 'text', ['objectid', 'id', 'ref', 'reference', 'key']],
    ['safe', 'Safe', 'text', ['safe', 'vault', 'folder', 'container']],
    ['lastModifiedBy', 'Last modified by', 'text', ['lastmodifiedby', 'modifiedby']]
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
  ]},
  recipient: { label: 'Reminder recipients', single: 'Recipient', fields: [
    ['sourceRef', 'Vault object name', 'text', ['name', 'objectname', 'sourceref']],
    ['account', 'Account', 'text', ['account', 'username', 'handle']],
    ['safe', 'Safe', 'text', ['safe']],
    ['platform', 'Platform', 'text', ['platform', 'address', 'network']],
    ['person', 'Person', 'text', ['person', 'name', 'fullname']],
    ['email', 'E-mail', 'text', ['email', 'mail', 'emailaddress']],
    ['role', 'To or CC', 'text', ['role', 'type', 'tocc']]
  ]},
  directory: { label: 'People directory (HR)', single: 'Person', fields: [
    ['gpn', 'Personnel number', 'text', ['gpn', 'personnelnumber', 'employeeid']],
    ['name', 'Name', 'text', ['name', 'businessname', 'fullname']],
    ['email', 'E-mail', 'text', ['email', 'emailaddress', 'mail']],
    ['lineManagerGpn', 'Line manager number', 'text', ['linemanagergpn', 'supervisorgpn']],
    ['lineManagerName', 'Line manager', 'text', ['linemanagername', 'linemanager', 'supervisorname']],
    ['rank', 'Rank', 'text', ['rank', 'corporatetitle']],
    ['division', 'Division', 'text', ['division', 'divisiondesc']]
  ]}
};
const REQUIRED = { rotation: [['account'], ['lastRotated', 'nextDue']], request: [['account'], ['status']], access: [['person'], ['account']], recipient: [['sourceRef', 'account', 'safe'], ['email', 'person']], directory: [['gpn'], ['email']] };
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', done: 'Done', other: 'Other' };

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtDate = s => s ? toDate(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtTs = s => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const ago = s => { const d = daysSince(s, new Date()); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };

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


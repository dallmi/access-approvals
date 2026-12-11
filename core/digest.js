import { norm } from './util.js';
import { peopleWithRoles } from './access.js';
import { metrics } from './metrics.js';
import { rotationReminders } from './reminders.js';
import { rotationEscalation } from './escalation.js';

export function approverEmailsFor(c, req) {
  const exclude = new Set([req.requestedFor, req.requestedBy].filter(Boolean).map(norm));
  return [...new Set(peopleWithRoles(c, req.roles).filter(p => !exclude.has(norm(p.name))).map(p => p.email).filter(Boolean))];
}

export function buildDigest(c, v, now, by) {
  const s = c.settings;
  const emailOf = name => { const p = Object.values(c.people).find(x => norm(x.name) === norm(name)); return p ? p.email || '' : ''; };
  return {
    generatedAt: now.toISOString(), generatedBy: by || 'unknown',
    settings: { warnDays: s.warnDays, dueSoonDays: s.dueSoonDays, oldRequestDays: s.oldRequestDays },
    rotations: v.rotations.filter(r => r.daysLeft != null && r.daysLeft <= s.dueSoonDays).sort((a, b) => a.daysLeft - b.daysLeft)
      .map(r => ({ account: r.accountName, platform: r.platform || '', spokesperson: r.spokesperson || '', owner: r.owner || '', ownerEmail: emailOf(r.owner), nextDue: r.due, daysLeft: r.daysLeft, bucket: r.bucket })),
    pendingRequests: v.requests.filter(r => r.status === 'pending' && r.local.state !== 'approved' && r.local.state !== 'rejected')
      .map(r => ({ requestId: r.requestId || '', account: r.accountName, platform: r.platform || '', requestType: r.requestType || '', requestedFor: r.requestedFor || '', ageDays: r.age, approverRoles: r.roles.map(x => x.name), approverEmails: approverEmailsFor(c, r), assignedTo: r.assigned ? r.assigned.name : '', sentToApprovers: !!(r.flow && r.flow.requested) })),
    expiringAccess: v.access.filter(a => a.daysLeft != null && a.daysLeft <= s.dueSoonDays).sort((a, b) => a.daysLeft - b.daysLeft)
      .map(a => ({ person: a.person, account: a.accountName, platform: a.platform || '', accessRole: a.accessRole || '', expiresAt: a.expiresAt, daysLeft: a.daysLeft, bucket: a.bucket })),
    staleSources: v.sources.filter(x => x.stale).map(x => ({ name: x.src.name, lastImport: x.latest ? x.latest.importedAt : '', ageDays: x.ageDays })),
    teamEmails: Object.values(c.people).map(p => p.email).filter(Boolean),
    // spec 5.11: new data goes into a new key, every field above stays as it was
    metrics: metrics(c, v, now),
    rotationReminders: rotationReminders(c, v, now),
    // escalation of overdue passwords: its own key and its own flow, so the weekly reminder stays as it was
    rotationEscalation: rotationEscalation(c, v, now)
  };
}

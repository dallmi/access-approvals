import { norm, normEmail, roleOf, hash, addDays, daysUntil, daysSince, isoTime, codeOrder } from './util.js';
import { gpnKey } from './directory.js';
import { grantMatches, stageOf, defVersionAt, stageTally } from './workflows.js';

export const canonical = (c, account) => { const a = String(account || '').trim(); const al = c.aliases[norm(a)]; return al ? al.canonical : a; };
export const accountKey = (c, account, platform) => norm(canonical(c, account)).replace(/^@/, '') + '|' + norm(platform);
export function itemKey(c, src, r) {
  if (src.kind === 'rotation') return `rot:${src.id}:${accountKey(c, r.account, r.platform)}`;
  if (src.kind === 'request') return `req:${src.id}:${r.requestId || hash([r.account, r.platform, r.requestType, r.requestedFor, r.requestedAt].join('|'))}`;
  if (src.kind === 'recipient') return `rcp:${src.id}:${norm(r.sourceRef || r.account || r.safe)}|${norm(r.platform)}|${normEmail(r.email)}|${roleOf(r.role)}`;
  if (src.kind === 'directory') return `dir:${src.id}:${gpnKey(r.gpn)}`;
  return `acc:${src.id}:${norm(r.person)}|${accountKey(c, r.account, r.platform)}|${norm(r.accessRole)}`;
}
export const rotationDays = (c, platform) => Number(c.settings.platformRotationDays?.[norm(platform)] || c.settings.defaultRotationDays || 90);
export function dueBucket(days, c) {
  if (days == null) return 'unknown';
  if (days < 0) return 'overdue';
  if (days <= c.settings.warnDays) return 'week';
  if (days <= c.settings.dueSoonDays) return 'month';
  return 'ok';
}
// `version` pins the definition: a stage that did not exist in that version grants nothing.
export const approverRoles = (c, workflowId, stageId, item, version) => (version && !stageOf(c, workflowId, stageId, version) ? [] : Object.values(c.roles).filter(r => (r.grants || []).some(g => grantMatches(g, workflowId, stageId, item))));
export const peopleWithRoles = (c, roles) => { const ids = new Set(roles.map(r => r.id)); return Object.values(c.people).filter(p => (p.roles || []).some(r => ids.has(r))); };

// Imports of one source in time order (client `importedAt`, normalised); equal times are ordered by id.
export const importOrder = (x, y) => codeOrder(isoTime(x.importedAt), isoTime(y.importedAt)) || codeOrder(String(x.id || ''), String(y.id || ''));

// The records of an import as written by anyone: only objects in an array count (a forged file must not crash replay).
export const recordList = i => (i && Array.isArray(i.records) ? i.records.filter(r => r && typeof r === 'object') : []);

// The workflow an item belongs to: its source's (`src.workflow`), Access Approvals when the source names none.
export const sourceWorkflow = src => (src && src.workflow) || 'access-approvals';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function deriveAccess(c, imports, now) {
  const out = { rotations: [], requests: [], access: [], recipients: [], people: [], sources: [], diffs: {}, byKey: new Map() };
  const bySource = {};
  imports.forEach(i => (bySource[i.sourceId] = bySource[i.sourceId] || []).push(i));
  Object.values(bySource).forEach(a => a.sort(importOrder));
  const common = (src, r, key, latest) => ({
    ...r, key, kind: src.kind, sourceId: src.id, sourceName: src.name, workflowId: sourceWorkflow(src),
    accountKey: accountKey(c, r.account, r.platform), accountName: canonical(c, r.account),
    defVersion: defVersionAt(c, sourceWorkflow(src), isoTime(latest.importedAt)),
    assigned: c.assign[key] ? c.people[c.assign[key].personId] || null : null,
    notes: c.notes[key] || []
  });
  for (const src of Object.values(c.sources)) {
    const imps = bySource[src.id] || [];
    const latest = imps[imps.length - 1], prev = imps[imps.length - 2];
    const ageDays = latest ? daysSince(latest.importedAt, now) : null;
    out.sources.push({ src, latest, prev, imports: imps, ageDays, stale: latest ? ageDays > Number(src.staleAfterDays || c.settings.staleAfterDays) : true });
    if (!latest) continue;
    if (src.kind === 'recipient') {
      recordList(latest).forEach(r => {
        const email = normEmail(r.email);
        const person = String(r.person || '').trim();
        // a row without a valid e-mail stays when it names a person: it may name a group (resolved with the groups)
        if (!EMAIL_RE.test(email) && !person) return;
        out.recipients.push({ key: itemKey(c, src, r), sourceId: src.id, importedAt: latest.importedAt, sourceRef: String(r.sourceRef || '').trim(), account: String(r.account || '').trim(), accountKey: r.account ? accountKey(c, r.account, r.platform) : '', platform: String(r.platform || '').trim(), safe: String(r.safe || '').trim(), person, email: EMAIL_RE.test(email) ? email : '', role: roleOf(r.role) });
      });
      continue;
    }
    if (src.kind === 'directory') {
      recordList(latest).forEach(r => {
        const email = normEmail(r.email), key = gpnKey(r.gpn);
        if (!key || !EMAIL_RE.test(email)) return;
        const t = v => String(v == null ? '' : v).trim();
        out.people.push({ gpn: t(r.gpn), gpnKey: key, name: t(r.name), email, lineManagerGpn: t(r.lineManagerGpn), lineManagerName: t(r.lineManagerName), rank: t(r.rank), division: t(r.division), sourceId: src.id, importedAt: latest.importedAt });
      });
      continue;
    }
    const items = recordList(latest).map(r => {
      const key = itemKey(c, src, r), it = common(src, r, key, latest);
      if (src.kind === 'rotation') {
        it.computedDue = !r.nextDue && !!r.lastRotated;
        it.due = r.nextDue || (r.lastRotated ? addDays(r.lastRotated, rotationDays(c, r.platform)) : null);
        it.daysLeft = daysUntil(it.due, now); it.bucket = dueBucket(it.daysLeft, c);
      } else if (src.kind === 'request') {
        it.age = r.requestedAt ? -daysUntil(r.requestedAt, now) : null;
        it.roles = approverRoles(c, it.workflowId, 'decide', r, it.defVersion);
        // only counted decisions (valid, verified or demo) decide the state: tool decisions and flow responses alike.
        // local.list and local.approvals show the counted tool decisions; it.uncounted the others with their reason;
        // local.counted = approvals that count for the state (tool decisions and flow responses), shown in the pill.
        const ds = c.decisions[key] || [];
        const appr = new Set(ds.filter(d => d.decision === 'approved').map(d => d.byId)).size;
        const t = stageTally(c, it.workflowId, 'decide', key, it.defVersion);
        const fl = c.flow[key] || {};
        it.flow = fl;
        it.uncounted = (c.uncounted || {})[key] || [];
        it.local = { list: ds, approvals: appr, counted: t.approvals, need: t.need, via: fl.completed ? 'flow' : 'tool',
          state: t.rejected ? 'rejected' : t.approvals >= t.need ? 'approved'
            : fl.requested && !fl.completed ? 'sent' : t.approvals > 0 ? 'partial' : 'none' };
      } else {
        it.daysLeft = daysUntil(r.expiresAt, now);
        it.bucket = r.expiresAt ? (it.daysLeft < 0 ? 'expired' : dueBucket(it.daysLeft, c)) : 'none';
      }
      return it;
    });
    items.forEach(it => { out[{ rotation: 'rotations', request: 'requests', access: 'access' }[src.kind]].push(it); out.byKey.set(it.key, it); });
    if (prev) {
      const prevKeys = new Map(recordList(prev).map(r => [itemKey(c, src, r), r]));
      const cur = new Set(items.map(i => i.key));
      out.diffs[src.id] = {
        added: items.filter(i => !prevKeys.has(i.key)).length,
        removed: [...prevKeys.keys()].filter(k => !cur.has(k)).length,
        resolved: src.kind === 'request' ? [...prevKeys].filter(([k, r]) => r.status === 'pending' && (!cur.has(k) || out.byKey.get(k).status !== 'pending')).length : 0,
        since: prev.importedAt
      };
    }
  }
  return out;
}

/* =========================================================================
   State: events are replayed into configuration; imports give the records
   ========================================================================= */
let store = null;
const data = { events: [], imports: [] };
let cfg = null, view = null;
const ui = { tab: 'overview', f: {}, sort: {}, drawer: null, showAll: false, sheet: 0 };

function replay(events) {
  const c = { settings: { ...DEFAULT_SETTINGS }, sources: {}, people: {}, roles: {}, aliases: {}, notes: {}, assign: {}, decisions: {}, flow: {} };
  [...events].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)).forEach(e => {
    const p = e.payload || {};
    switch (e.type) {
      case 'settings_set': c.settings[p.key] = p.value; break;
      case 'source_upsert': c.sources[p.id] = p; break;
      case 'source_remove': delete c.sources[p.id]; break;
      case 'person_upsert': c.people[p.id] = p; break;
      case 'person_remove': delete c.people[p.id]; break;
      case 'role_upsert': c.roles[p.id] = p; break;
      case 'role_remove': delete c.roles[p.id]; break;
      case 'alias_set': c.aliases[norm(p.alias)] = { alias: p.alias, canonical: p.canonical }; break;
      case 'alias_remove': delete c.aliases[norm(p.alias)]; break;
      case 'note_added': (c.notes[p.itemKey] = c.notes[p.itemKey] || []).push({ text: p.text, by: e.by, at: e.at }); break;
      case 'item_assigned': c.assign[p.itemKey] = { personId: p.personId, by: e.by, at: e.at }; break;
      case 'decision_recorded': (c.decisions[p.itemKey] = c.decisions[p.itemKey] || []).push({ decision: p.decision, comment: p.comment, by: e.by, byId: p.byId, at: e.at }); break;
      case 'approval_requested': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).requested = { at: e.at, by: e.by, approverEmails: p.approverEmails || [], eventId: e.id }; break;
      case 'approval_completed': (c.flow[p.itemKey] = c.flow[p.itemKey] || {}).completed = { at: e.at, outcome: p.outcome, responses: p.responses || [] }; break;
    }
  });
  return c;
}
const canonical = (c, account) => { const a = String(account || '').trim(); const al = c.aliases[norm(a)]; return al ? al.canonical : a; };
const accountKey = (c, account, platform) => norm(canonical(c, account)).replace(/^@/, '') + '|' + norm(platform);
function itemKey(c, src, r) {
  if (src.kind === 'rotation') return `rot:${src.id}:${accountKey(c, r.account, r.platform)}`;
  if (src.kind === 'request') return `req:${src.id}:${r.requestId || hash([r.account, r.platform, r.requestType, r.requestedFor, r.requestedAt].join('|'))}`;
  return `acc:${src.id}:${norm(r.person)}|${accountKey(c, r.account, r.platform)}|${norm(r.accessRole)}`;
}
const rotationDays = (c, platform) => Number(c.settings.platformRotationDays?.[norm(platform)] || c.settings.defaultRotationDays || 90);
function dueBucket(days, c) {
  if (days == null) return 'unknown';
  if (days < 0) return 'overdue';
  if (days <= c.settings.warnDays) return 'week';
  if (days <= c.settings.dueSoonDays) return 'month';
  return 'ok';
}
const roleMatches = (role, req) => {
  const types = list(role.requestTypes), plats = list(role.platforms);
  const t = types.includes('*') || !req.requestType || types.some(x => norm(x) === norm(req.requestType));
  const p = plats.includes('*') || !req.platform || plats.some(x => norm(x) === norm(req.platform));
  return t && p;
};
const approverRoles = (c, req) => Object.values(c.roles).filter(r => roleMatches(r, req));
const peopleWithRoles = (c, roles) => { const ids = new Set(roles.map(r => r.id)); return Object.values(c.people).filter(p => (p.roles || []).some(r => ids.has(r))); };
const me = () => cfg && cfg.people[localStorage.getItem('aa_me') || ''] || null;
function canDecide(req, person) {
  if (!person || flowMode() || req.status !== 'pending' || ['approved', 'rejected', 'sent'].includes(req.local.state)) return false;
  if ([req.requestedFor, req.requestedBy].some(n => n && norm(n) === norm(person.name))) return false;
  if (req.local.list.some(d => d.byId === person.id)) return false;
  return approverRoles(cfg, req).some(r => (person.roles || []).includes(r.id));
}

function derive() {
  cfg = replay(data.events);
  const c = cfg, out = { rotations: [], requests: [], access: [], sources: [], diffs: {}, byKey: new Map() };
  const bySource = {};
  data.imports.forEach(i => (bySource[i.sourceId] = bySource[i.sourceId] || []).push(i));
  Object.values(bySource).forEach(a => a.sort((x, y) => x.importedAt.localeCompare(y.importedAt)));
  const common = (src, r, key) => ({
    ...r, key, kind: src.kind, sourceId: src.id, sourceName: src.name,
    accountKey: accountKey(c, r.account, r.platform), accountName: canonical(c, r.account),
    assigned: c.assign[key] ? c.people[c.assign[key].personId] || null : null,
    notes: c.notes[key] || []
  });
  for (const src of Object.values(c.sources)) {
    const imps = bySource[src.id] || [];
    const latest = imps[imps.length - 1], prev = imps[imps.length - 2];
    const ageDays = latest ? daysSince(latest.importedAt) : null;
    out.sources.push({ src, latest, prev, imports: imps, ageDays, stale: latest ? ageDays > Number(src.staleAfterDays || c.settings.staleAfterDays) : true });
    if (!latest) continue;
    const items = latest.records.map(r => {
      const key = itemKey(c, src, r), it = common(src, r, key);
      if (src.kind === 'rotation') {
        it.computedDue = !r.nextDue && !!r.lastRotated;
        it.due = r.nextDue || (r.lastRotated ? addDays(r.lastRotated, rotationDays(c, r.platform)) : null);
        it.daysLeft = daysUntil(it.due); it.bucket = dueBucket(it.daysLeft, c);
      } else if (src.kind === 'request') {
        it.age = r.requestedAt ? -daysUntil(r.requestedAt) : null;
        it.roles = approverRoles(c, r);
        const ds = c.decisions[key] || [];
        const appr = new Set(ds.filter(d => d.decision === 'approved').map(d => d.byId)).size;
        const need = Number(c.settings.requiredApprovals || 1);
        const fl = c.flow[key] || {};
        it.flow = fl;
        it.local = { list: ds, approvals: appr, need, via: fl.completed ? 'flow' : 'tool',
          state: fl.completed ? (fl.completed.outcome === 'approved' ? 'approved' : 'rejected')
            : ds.some(d => d.decision === 'rejected') ? 'rejected' : appr >= need ? 'approved'
            : fl.requested ? 'sent' : appr > 0 ? 'partial' : 'none' };
      } else {
        it.daysLeft = daysUntil(r.expiresAt);
        it.bucket = r.expiresAt ? (it.daysLeft < 0 ? 'expired' : dueBucket(it.daysLeft, c)) : 'none';
      }
      return it;
    });
    items.forEach(it => { out[{ rotation: 'rotations', request: 'requests', access: 'access' }[src.kind]].push(it); out.byKey.set(it.key, it); });
    if (prev) {
      const prevKeys = new Map(prev.records.map(r => [itemKey(c, src, r), r]));
      const cur = new Set(items.map(i => i.key));
      out.diffs[src.id] = {
        added: items.filter(i => !prevKeys.has(i.key)).length,
        removed: [...prevKeys.keys()].filter(k => !cur.has(k)).length,
        resolved: src.kind === 'request' ? [...prevKeys].filter(([k, r]) => r.status === 'pending' && (!cur.has(k) || out.byKey.get(k).status !== 'pending')).length : 0,
        since: prev.importedAt
      };
    }
  }
  view = out;
  return out;
}

/* =========================================================================
   Writing: events, imports, digest
   ========================================================================= */
async function emit(type, payload, opts) {
  const p = me();
  const e = { id: uid(), type, at: new Date().toISOString(), by: (opts && opts.by) || (p ? p.name : 'unknown'), payload };
  await store.writeEvent(e);
  data.events.push(e);
  if (!opts || !opts.silent) { refresh(); scheduleDigest(); }
  return e;
}
let digestTimer = null;
function scheduleDigest() { if (store && store.shared) { clearTimeout(digestTimer); digestTimer = setTimeout(writeDigest, 1500); } }
function buildDigest() {
  const c = cfg, v = view, s = c.settings;
  const emailOf = name => { const p = Object.values(c.people).find(x => norm(x.name) === norm(name)); return p ? p.email || '' : ''; };
  return {
    generatedAt: new Date().toISOString(), generatedBy: me() ? me().name : 'unknown',
    settings: { warnDays: s.warnDays, dueSoonDays: s.dueSoonDays, oldRequestDays: s.oldRequestDays },
    rotations: v.rotations.filter(r => r.daysLeft != null && r.daysLeft <= s.dueSoonDays).sort((a, b) => a.daysLeft - b.daysLeft)
      .map(r => ({ account: r.accountName, platform: r.platform || '', spokesperson: r.spokesperson || '', owner: r.owner || '', ownerEmail: emailOf(r.owner), nextDue: r.due, daysLeft: r.daysLeft, bucket: r.bucket })),
    pendingRequests: v.requests.filter(r => r.status === 'pending' && r.local.state !== 'approved' && r.local.state !== 'rejected')
      .map(r => ({ requestId: r.requestId || '', account: r.accountName, platform: r.platform || '', requestType: r.requestType || '', requestedFor: r.requestedFor || '', ageDays: r.age, approverRoles: r.roles.map(x => x.name), approverEmails: approverEmailsFor(r), assignedTo: r.assigned ? r.assigned.name : '', sentToApprovers: !!(r.flow && r.flow.requested) })),
    expiringAccess: v.access.filter(a => a.daysLeft != null && a.daysLeft <= s.dueSoonDays).sort((a, b) => a.daysLeft - b.daysLeft)
      .map(a => ({ person: a.person, account: a.accountName, platform: a.platform || '', accessRole: a.accessRole || '', expiresAt: a.expiresAt, daysLeft: a.daysLeft, bucket: a.bucket })),
    staleSources: v.sources.filter(x => x.stale).map(x => ({ name: x.src.name, lastImport: x.latest ? x.latest.importedAt : '', ageDays: x.ageDays })),
    teamEmails: Object.values(c.people).map(p => p.email).filter(Boolean)
  };
}
async function writeDigest() { try { await store.writeDigest(buildDigest()); } catch (e) { console.warn('digest', e); } }


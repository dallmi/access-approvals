/* =========================================================================
   Demo data (invented)
   ========================================================================= */
function buildDemo() {
  let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const day = n => addDays(isoDate(new Date()), n);
  const ts = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h || 9, Math.floor(rnd() * 59), 0, 0); return d.toISOString(); };
  const events = [];
  const ev = (type, payload, at, by) => events.push({ id: uid(), type, at, by: by || 'setup', payload });
  DEFAULT_ROLES.forEach(r => ev('role_upsert', r, ts(-60)));
  ev('settings_set', { key: 'platformRotationDays', value: { x: 60 } }, ts(-60));
  const people = [
    ['p-anna', 'Anna Keller', ['r-lead', ADMIN_ROLE]], ['p-marc', 'Marc Weber', ['r-sec']], ['p-lea', 'Lea Brunner', ['r-comms']],
    ['p-tom', 'Tom Fischer', ['r-admin']], ['p-sara', 'Sara Rossi', ['r-comms', 'r-admin']], ['p-jon', 'Jon Meier', []]
  ];
  people.forEach(([id, name, roles]) => ev('person_upsert', { id, name, email: name.toLowerCase().replace(' ', '.') + '@example.com', roles }, ts(-59)));
  const sources = [
    { id: 'vault', name: 'Credential vault export', kind: 'rotation', headers: ['Account Name', 'Network', 'Spokesperson', 'Owner', 'Password Last Changed', 'Next Rotation', 'State', 'Object ID'], mapping: { account: 'Account Name', platform: 'Network', spokesperson: 'Spokesperson', owner: 'Owner', lastRotated: 'Password Last Changed', nextDue: 'Next Rotation', status: 'State', sourceRef: 'Object ID' }, dateFormat: 'auto', statusMap: {} },
    { id: 'portal', name: 'Access request portal', kind: 'request', headers: ['Request #', 'Target Account', 'Platform', 'Type', 'Requested For', 'Requested By', 'Created', 'Status', 'Current Approver'], mapping: { requestId: 'Request #', account: 'Target Account', platform: 'Platform', requestType: 'Type', requestedFor: 'Requested For', requestedBy: 'Requested By', requestedAt: 'Created', status: 'Status', approver: 'Current Approver' }, dateFormat: 'dmy', statusMap: {} },
    { id: 'register', name: 'Access register', kind: 'access', headers: ['User', 'Account', 'Platform', 'Role', 'Granted On', 'Valid Until', 'Granted By'], mapping: { person: 'User', account: 'Account', platform: 'Platform', accessRole: 'Role', grantedAt: 'Granted On', expiresAt: 'Valid Until', grantedBy: 'Granted By' }, dateFormat: 'auto', statusMap: {} }
  ];
  sources.forEach(s => ev('source_upsert', s, ts(-30)));
  const speakers = [['Group CEO', 'ceo_office'], ['Group CFO', 'cfo_office'], ['Chief Economist', 'chief_economist'], ['Head of Research', 'research_head'], ['Regional CEO EMEA', 'emea_ceo'], ['Regional CEO APAC', 'apac_ceo'], ['Head of Sustainability', 'sustainability_lead'], ['Chief Investment Officer', 'cio_views']];
  const plats = ['LinkedIn', 'X', 'Instagram', 'YouTube', 'Threads'];
  const accounts = [];
  speakers.forEach(([sp, h]) => plats.filter(() => rnd() < 0.55).concat(['LinkedIn']).filter((v, i, a) => a.indexOf(v) === i).forEach(p => accounts.push({ sp, account: '@' + h, platform: p })));
  const owners = ['Tom Fischer', 'Sara Rossi', 'Anna Keller'];
  const offsets = [-12, -3, 2, 5, 6, 11, 18, 24, 29, 35, 47, 52, 63, 70, 81, 88];
  const rotRecords = accounts.map((a, i) => {
    const due = offsets[i % offsets.length] + Math.floor(rnd() * 4);
    const interval = a.platform === 'X' ? 60 : 90;
    const r = { account: a.account, platform: a.platform, spokesperson: a.sp, owner: pick(owners), lastRotated: day(Math.min(due - interval, -1)), status: due < 0 ? 'Overdue' : 'Active', sourceRef: 'OBJ-' + (1000 + i) };
    if (i % 4 !== 0) r.nextDue = day(due);
    return r;
  });
  const types = ['New access', 'New access', 'Removal', 'Rotation', 'Role change'];
  const names = ['Nina Graf', 'Paul Huber', 'Eva Schmid', 'Luca Bianchi', 'Mia Frei', 'Jon Meier', 'Sara Rossi'];
  const mkReq = (i, ageDays, status) => { const a = accounts[(i * 3) % accounts.length]; return { requestId: 'REQ-' + (4100 + i), account: a.account, platform: a.platform, requestType: types[i % types.length], requestedFor: names[i % names.length], requestedBy: pick(['Lea Brunner', 'Anna Keller', 'Nina Graf']), requestedAt: day(-ageDays), status, statusRaw: { pending: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', done: 'Completed' }[status], approver: '' }; };
  const reqOld = [mkReq(1, 20, 'pending'), mkReq(2, 15, 'pending'), mkReq(3, 12, 'pending'), mkReq(4, 9, 'pending'), mkReq(5, 7, 'approved'), mkReq(6, 6, 'pending'), mkReq(7, 4, 'pending')];
  const reqNew = [mkReq(1, 20, 'pending'), mkReq(2, 15, 'approved'), mkReq(3, 12, 'pending'), mkReq(4, 9, 'pending'), mkReq(6, 6, 'pending'), mkReq(7, 4, 'pending'), mkReq(8, 2, 'pending'), mkReq(9, 1, 'pending'), mkReq(10, 0, 'pending'), mkReq(11, 3, 'rejected')];
  const accRecords = [];
  accounts.forEach((a, i) => {
    const n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const exp = [-4, 12, 26, 45, 75, 90, 120, 160, 200, 220, 300, null, null][Math.floor(rnd() * 13)];
      const r = { person: names[(i + k * 2) % names.length], account: a.account, platform: a.platform, accessRole: pick(['Admin', 'Editor', 'Editor', 'Analyst']), grantedAt: day(-200 + Math.floor(rnd() * 150)), grantedBy: pick(['Anna Keller', 'Marc Weber']) };
      if (exp !== null) r.expiresAt = day(exp);
      accRecords.push(r);
    }
  });
  const imports = [
    { id: uid(), sourceId: 'vault', sourceName: 'Credential vault export', kind: 'rotation', importedAt: ts(-2, 8), importedBy: 'Tom Fischer', fileName: 'vault_export.xlsx', rowCount: rotRecords.length, records: rotRecords },
    { id: uid(), sourceId: 'portal', sourceName: 'Access request portal', kind: 'request', importedAt: ts(-8, 9), importedBy: 'Lea Brunner', fileName: 'requests_open.csv', rowCount: reqOld.length, records: reqOld },
    { id: uid(), sourceId: 'portal', sourceName: 'Access request portal', kind: 'request', importedAt: ts(-1, 9), importedBy: 'Lea Brunner', fileName: 'requests_open.csv', rowCount: reqNew.length, records: reqNew },
    { id: uid(), sourceId: 'register', sourceName: 'Access register', kind: 'access', importedAt: ts(-10, 10), importedBy: 'Marc Weber', fileName: 'access_register.json', rowCount: accRecords.length, records: accRecords }
  ];
  const k0 = `rot:vault:${rotRecords[0].account.replace(/^@/, '')}|${norm(rotRecords[0].platform)}`;
  ev('item_assigned', { itemKey: k0, personId: 'p-tom' }, ts(-1, 10), 'Anna Keller');
  ev('note_added', { itemKey: k0, text: 'Spokesperson travelling until Friday — rotate on Monday together with the assistant.' }, ts(-1, 11), 'Tom Fischer');
  ev('note_added', { itemKey: 'req:portal:REQ-4101', text: 'Asked the requester why Admin is needed; Editor should be enough.' }, ts(-5, 14), 'Lea Brunner');
  ev('decision_recorded', { itemKey: 'req:portal:REQ-4106', decision: 'approved', comment: 'OK for the campaign period.', byId: 'p-lea' }, ts(-2, 15), 'Lea Brunner');
  ev('alias_set', { alias: 'CEO Office LinkedIn', canonical: '@ceo_office' }, ts(-20));
  ev('approval_requested', { itemKey: 'req:portal:REQ-4108', approverEmails: ['anna.keller@example.com', 'marc.weber@example.com', 'lea.brunner@example.com'] }, ts(-1, 9), 'Lea Brunner');
  ev('approval_completed', { itemKey: 'req:portal:REQ-4108', outcome: 'approved', responses: [{ name: 'Marc Weber', email: 'marc.weber@example.com', response: 'Approve', comments: 'Approved for the conference week.', at: ts(-1, 11) }] }, ts(-1, 11), 'Power Automate');
  ev('approval_requested', { itemKey: 'req:portal:REQ-4109', approverEmails: ['anna.keller@example.com', 'marc.weber@example.com'] }, ts(0, 8), 'Lea Brunner');
  [['reminderTeamMailbox', 'social-media-team@example.com'], ['reminderEscalation', 'on'], ['reminderHeadOfTeam', 'eva.lang@example.com'], ['reminderLevel3Days', 7], ['reminderSendNow', 'on']]
    .forEach(([key, value]) => ev('settings_set', { key, value }, new Date(Date.now() - 30 * 864e5).toISOString()));
  // History for the rotation overview: the password before the current one, a weekly export for 20 weeks, and the
  // reminder the flow logged every Monday for what was due within 30 days. One week is held (no fresh export).
  const today = isoDate(new Date()), keyOf = r => `rot:vault:${r.account.replace(/^@/, '')}|${norm(r.platform)}`;
  const dueAt = r => r.nextDue || addDays(r.lastRotated, r.platform === 'X' ? 60 : 90);
  const before = rotRecords.map((r, i) => {
    const interval = r.platform === 'X' ? 60 : 90, prevDue = addDays(r.lastRotated, [9, 13, 4, -4, 17, 2, 21, -1, 11, 6][i % 10]);
    const b = { ...r, lastRotated: addDays(prevDue, -interval), status: 'Active' };
    if (r.nextDue) b.nextDue = prevDue; else delete b.nextDue;
    return b;
  });
  const stateOn = d => rotRecords.map((r, i) => (d < r.lastRotated ? before[i] : r));
  const lastMonday = addDays(today, -((toDate(today).getDay() + 6) % 7 || 7)), heldWeek = addDays(lastMonday, -7 * 9);
  for (let w = 19; w >= 0; w--) {
    const monday = addDays(lastMonday, -7 * w), friday = addDays(monday, -3), at = monday + 'T07:00:00.000Z';
    if (monday === heldWeek) { ev('reminder_sent', { kind: 'held', reason: 'stale-import', group: null, to: [], cc: [], itemKeys: [] }, at, 'Power Automate'); continue; }
    if (friday < addDays(today, -2)) imports.push({ id: uid(), sourceId: 'vault', sourceName: 'Credential vault export', kind: 'rotation', importedAt: friday + 'T09:00:00.000Z', importedBy: 'Tom Fischer', fileName: 'vault_export.xlsx', rowCount: rotRecords.length, records: stateOn(friday) });
    const keys = stateOn(monday).filter(r => daysUntil(dueAt(r), toDate(monday)) <= 30).map(keyOf);
    if (keys.length) ev('reminder_sent', { kind: 'team', group: null, to: ['social-media-team@example.com'], cc: [], itemKeys: keys }, at, 'Power Automate');
    const late = stateOn(monday).filter(r => daysUntil(dueAt(r), toDate(monday)) <= -7).map(keyOf);
    if (late.length) ev('reminder_sent', { kind: 'escalation', level: 3, group: 'head-of-team', to: ['eva.lang@example.com'], cc: ['social-media-team@example.com'], itemKeys: late }, monday + 'T07:30:00.000Z', 'Power Automate');
  }
  return { events, imports };
}

/* ---------- start ---------- */
if (location.hash === '#golden') window.__aa = { replay: (events, imports) => replay(events, BUNDLED_WORKFLOWS, {}, 'demo', imports || data.imports), derive, view: () => view, stores: { FolderStore, DemoStore, ListStore }, poll, metricsCard: v => vMetricsCard(metrics(cfg, v || view, new Date())), buildDigest: () => buildDigest(cfg, view, new Date(), me() ? me().name : 'unknown'), data, refresh, flush: flushPending, wsKey };  // test hook: golden reference
derive(); renderView(); checkRemembered(true);
})();

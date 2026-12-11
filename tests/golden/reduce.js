// Shared reducers for the golden reference (CommonJS: used by capture.js and, via createRequire, by .mjs tests).
// They strip everything that is bulky or object-identity based (byKey map, src/imports objects)
// and keep the fields that carry the derived behaviour.
function reduceItem(it) {
  return {
    key: it.key, kind: it.kind,
    bucket: it.bucket === undefined ? null : it.bucket,
    daysLeft: it.daysLeft === undefined ? null : it.daysLeft,
    age: it.age === undefined ? null : it.age,
    due: it.due === undefined ? null : it.due,
    // local.counted (Task 9) came after the capture; it is checked against stageTally in parity.test.mjs
    local: it.local === undefined ? null : (({ counted, ...l }) => l)(it.local),
    assigned: it.assigned ? it.assigned.name : null,
    notesCount: (it.notes || []).length,
    roles: (it.roles || []).map(r => r.id)
  };
}

function reduceSource(s) {
  return {
    id: s.src.id, name: s.src.name, kind: s.src.kind,
    ageDays: s.ageDays === undefined ? null : s.ageDays, stale: s.stale,
    importIds: s.imports.map(i => i.id),
    latestId: s.latest ? s.latest.id : null, prevId: s.prev ? s.prev.id : null
  };
}

function reduceView(view) {
  return {
    rotations: view.rotations.map(reduceItem),
    requests: view.requests.map(reduceItem),
    access: view.access.map(reduceItem),
    sources: view.sources.map(reduceSource),
    diffs: view.diffs
  };
}

// The whole digest is compared. `metrics` (spec 5.11, plan 2 task 3) came after the capture: it is the only key the
// golden digest gained, added to demo.json from core/metrics.js on the golden events; every earlier field is unchanged.
// `rotationReminders` (plan 5, task 2) is the second: added to demo.json from core/reminders.js on the golden events
// (the demo has no safe column, so one group with safe null); every earlier field, `metrics` included, is unchanged.
// Its recipients task added `test`, `testRecipient`, `team`, `coverage` and `to`/`via` on each account (regenerated from core/reminders.js).
function reduceDigest(digest) { return JSON.parse(JSON.stringify(digest)); }

module.exports = { reduceView, reduceDigest, reduceItem };

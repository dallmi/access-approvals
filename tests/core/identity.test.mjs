import test from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../../core/replay.js';
import { resolveIdentity } from '../../core/identity.js';

const ev = (id, at, type, payload, by = 'Anna Keller') => ({ id, at, type, by, payload });
// people come only from configuration a verified admin made (Task 7): Anna writes both records (stamp mode: she is
// listed in stamps/_bootstrap.json; author mode: her earliest person_upsert, `account` = her sign-in)
const asAnna = e => ({ ...e, _file: e.id + '.json', account: 'anna.keller@example.com' });
const people = [
  asAnna(ev('p1', '2026-01-01T00:00:00Z', 'person_upsert', { id: 'anna', name: 'Anna Keller', email: 'anna.keller@example.com', roles: [] })),
  asAnna(ev('p2', '2026-01-01T00:00:01Z', 'person_upsert', { id: 'lea', name: 'Lea Brunner', email: 'lea.brunner@example.com', roles: [] }))
];
const decide = (id, by, extra = {}) => ({ ...ev(id, '2026-02-01T10:00:00Z', 'decision_recorded', { itemKey: 'req:x:1', decision: 'approved', ...extra }, by), _file: id + '.json' });
const stamp = (eventId, o = {}) => ({ eventId, fileName: eventId + '.json', createdBy: 'anna.keller@example.com', modifiedBy: 'anna.keller@example.com', created: '2026-02-01T10:03:00Z', modified: '2026-02-01T10:03:00Z', versionLabel: '1.0', stampedAt: '2026-02-01T10:05:00Z', ...o });
const peopleStamps = { _bootstrap: { admins: ['anna.keller@example.com'] }, ...Object.fromEntries(people.map(e => [e.id, stamp(e.id, { created: e.at, modified: e.at })])) };
const idOf = (events, stamps, mode = 'stamp') => replay([...people, ...events], [], { ...peopleStamps, ...stamps }, mode).identity;

test('verified: stamp e-mail matches a person; time comes from the stamp', () => {
  const i = idOf([decide('d1', 'Anna Keller')], { d1: stamp('d1') }).d1;
  assert.deepEqual(i, { status: 'verified', email: 'anna.keller@example.com', personId: 'anna', labelMismatch: false, time: '2026-02-01T10:03:00Z' });
});

test('e-mail comparison ignores case and surrounding spaces', () => {
  const i = idOf([decide('d1', 'Anna Keller')], { d1: stamp('d1', { createdBy: 'Anna.Keller@example.com ', modifiedBy: ' ANNA.keller@example.com' }) }).d1;
  assert.equal(i.status, 'verified');
  assert.equal(i.personId, 'anna');
  assert.equal(i.email, 'anna.keller@example.com');
});

test('no stamp yet: pending, time from the event', () => {
  const i = idOf([decide('d1', 'Anna Keller')], {}).d1;
  assert.deepEqual(i, { status: 'pending', email: null, personId: null, labelMismatch: false, time: '2026-02-01T10:00:00Z' });
});

test('modified by someone else: tampered', () => {
  const i = idOf([decide('d1', 'Anna Keller')], { d1: stamp('d1', { modifiedBy: 'lea.brunner@example.com' }) }).d1;
  assert.equal(i.status, 'tampered');
  assert.equal(i.time, '2026-02-01T10:00:00Z');
});

test('version label other than 1.0: tampered', () => {
  assert.equal(idOf([decide('d1', 'Anna Keller')], { d1: stamp('d1', { versionLabel: '2.0' }) }).d1.status, 'tampered');
});

test('label Lea, sign-in Anna: counted for Anna, labelMismatch set', () => {
  const i = idOf([decide('d1', 'Lea Brunner')], { d1: stamp('d1') }).d1;
  assert.equal(i.status, 'verified');
  assert.equal(i.personId, 'anna');
  assert.equal(i.labelMismatch, true);
});

test('payload.byId wins over the label for the mismatch check', () => {
  assert.equal(idOf([decide('d1', 'Lea Brunner', { byId: 'anna' })], { d1: stamp('d1') }).d1.labelMismatch, false);
  assert.equal(idOf([decide('d1', 'Anna Keller', { byId: 'lea' })], { d1: stamp('d1') }).d1.labelMismatch, true);
});

test('sign-in without a matching person: verified, no personId, no mismatch', () => {
  const i = idOf([decide('d1', 'Anna Keller')], { d1: stamp('d1', { createdBy: 'flow@example.com', modifiedBy: 'flow@example.com' }) }).d1;
  assert.equal(i.status, 'verified');
  assert.equal(i.personId, null);
  assert.equal(i.email, 'flow@example.com');
  assert.equal(i.labelMismatch, false);
});

test('out of order: stamp first, event in a later load gives the same identity as one load', () => {
  const e = decide('d1', 'Lea Brunner');
  const s = stamp('d1');
  const once = idOf([e], { d1: s });
  // load 1: only the stamp; load 2: only the event. Replaying the union must match.
  const stamps = { ...{ d1: s } };
  const first = idOf([], stamps);
  assert.equal(first.d1, undefined); // a stamp without its event yields nothing
  const second = idOf([e], stamps);
  assert.deepEqual(second, once);
  // and the reverse: event first (pending), stamp later
  assert.equal(idOf([e], {}).d1.status, 'pending');
  assert.deepEqual(idOf([e], { d1: s }), once);
});

test('a stamp overwritten by the flow replaces the earlier one', () => {
  const e = decide('d1', 'Anna Keller');
  assert.equal(idOf([e], { d1: stamp('d1') }).d1.status, 'verified');
  assert.equal(idOf([e], { d1: stamp('d1', { modifiedBy: 'lea.brunner@example.com', versionLabel: '2.0' }) }).d1.status, 'tampered');
});

test('demo mode: every event is demo, stamps ignored', () => {
  const i = replay([...people, decide('d1', 'Anna Keller')], [], { d1: stamp('d1') }, 'demo').identity.d1;
  assert.deepEqual(i, { status: 'demo', email: null, personId: null, labelMismatch: false, time: '2026-02-01T10:00:00Z' });
});

test('replay defaults to stamp mode (fails closed)', () => {
  assert.equal(replay([...people, decide('d1', 'Anna Keller')], []).identity.d1.status, 'pending');
});

test('author mode (lists): event.account is the sign-in', () => {
  const e = { ...decide('d1', 'Lea Brunner'), account: ' Anna.Keller@example.com' };
  const i = replay([...people, e], [], {}, 'author').identity.d1;
  assert.deepEqual(i, { status: 'verified', email: 'anna.keller@example.com', personId: 'anna', labelMismatch: true, time: '2026-02-01T10:00:00Z' });
  const none = replay([...people, decide('d2', 'Lea Brunner')], [], {}, 'author').identity.d2;
  assert.equal(none.status, 'pending');
});

test('resolveIdentity is usable directly on a state', () => {
  const state = replay(people, [], peopleStamps);
  const r = resolveIdentity(state, decide('d1', 'Anna Keller'), stamp('d1'), 'stamp');
  assert.equal(r.status, 'verified');
});

test('stamp made for another file is not verified', () => {
  const e = { ...decide('d1', 'Anna Keller'), _file: 'copy-by-lea.json' };
  assert.equal(idOf([e], { d1: stamp('d1') }).d1.status, 'conflict');
});

test('duplicate event id: the file the stamp names resolves, every other copy is conflict, in either arrival order (R13)', () => {
  const real = decide('d1', 'Anna Keller'), forged = { ...decide('d1', 'Anna Keller', { byId: 'anna' }), _file: 'forged-by-lea.json' };
  const s = { d1: stamp('d1') };
  const a = idOf([real, forged], s), b = idOf([forged, real], s);
  assert.equal(a.d1.status, 'verified');
  assert.deepEqual(a, b);
  assert.deepEqual(replay([...people, forged, real], [], s).copies, [{ kind: 'event', id: 'd1', file: 'forged-by-lea.json' }]);
  // without a stamp naming one of them, every copy is conflict
  assert.equal(idOf([real, forged], {}).d1.status, 'conflict');
  assert.equal(replay([...people, real, forged], [], {}, 'author').identity.d1.status, 'conflict');
});

test('an e-mail change after the event does not re-attribute it', () => {
  const e = decide('d1', 'Lea Brunner');
  const s = { d1: stamp('d1', { createdBy: 'lea.brunner@example.com', modifiedBy: 'lea.brunner@example.com' }) };
  const later = asAnna(ev('p9', '2026-03-01T00:00:00Z', 'person_upsert', { id: 'anna', name: 'Anna Keller', email: 'lea.brunner@example.com', roles: ['admin'] }));
  const st = { ...s, p9: stamp('p9', { created: later.at, modified: later.at }) };
  assert.equal(idOf([e], st).d1.personId, 'lea');
  assert.equal(idOf([e, later], st).d1.personId, 'lea');
  assert.deepEqual(idOf([e, later], st).p9, { status: 'verified', email: 'anna.keller@example.com', personId: 'anna', labelMismatch: false, time: later.at });
});

import { peopleWithRoles } from '../core/access.js';
import { checkDecide } from '../core/execute.js';

// The workflow view registry. A view is the only place that knows the shape of one workflow's items:
//   items(state) -> item[]                      state = { cfg, view } (cfg = replayed State, view = deriveAccess)
//   summary(item, state) -> ItemSummary         common fields: key, workflow, kind, state, assignedTo, ageDays
//   detail(item, state) -> ItemDetail           summary plus notes, decisions, ...
//   canDecide(item, state, personId, now) -> bool
//   overdue(item, state) -> bool                optional: backs the `overdue` filter
// A new workflow plugs in by adding an entry to VIEWS; the desk and the tools never change.

const AA = 'access-approvals';

const accessApprovals = {
  items: ({ view }) => [...view.requests, ...view.rotations, ...view.access],

  summary(it, { cfg }) {
    const l = it.local;
    return {
      key: it.key, workflow: (cfg.sources[it.sourceId] || {}).workflow || AA, kind: it.kind,
      account: it.accountName, platform: it.platform,
      requestType: it.requestType, requestedFor: it.requestedFor, requestedBy: it.requestedBy, requestedAt: it.requestedAt,
      sourceStatus: it.status, state: l ? l.state : null, approvals: l ? l.counted + '/' + l.need : null,
      assignedTo: it.assigned ? it.assigned.name : null, ageDays: it.age ?? null, source: it.sourceName
    };
  },

  detail(it, state) {
    return {
      ...this.summary(it, state),
      notes: (it.notes || []).map(n => ({ at: n.at, by: n.by, text: n.text })),
      decisions: ((it.local || {}).list || []).map(d => ({ at: d.at, by: d.by, decision: d.decision, comment: d.comment })),
      uncounted: (it.uncounted || []).map(d => ({ by: d.by, status: d.status, reason: d.reason })),
      flow: { requested: !!(it.flow && it.flow.requested), completed: !!(it.flow && it.flow.completed) },
      couldDecide: peopleWithRoles(state.cfg, it.roles || []).map(p => p.name)
    };
  },

  canDecide(it, state, personId, now) {
    return it.kind === 'request' && checkDecide(state.cfg, it, personId, this.summary(it, state).workflow, 'decide', now).ok;
  },

  overdue: (it, { cfg }) => it.kind === 'request' ? it.age > cfg.settings.oldRequestDays : ['overdue', 'expired'].includes(it.bucket)
};

export const VIEWS = { [AA]: accessApprovals };
export const viewFor = workflowId => VIEWS[workflowId] || null;

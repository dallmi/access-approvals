import { DAY, isoTime } from './util.js';
import { stageTally } from './workflows.js';

// Metrics for Access Approvals (spec 5.11): measures that show the tool's value. Pure: `now` comes in.
// A request is closed by the counted decision that made its tally reach `need`, or by the first counted rejection
// (the tally of stageTally, replayed entry by entry); that entry's rule time `at` is the close time and its `via`
// says whether the tool or the flow decided. Days and months are UTC calendar dates.
// Days to decision = whole days from `requestedAt` (a date) to the close date, never negative; a request without a
// readable `requestedAt` counts as decided but has no duration, and while open it is in no age bucket. Median and
// p90: nearest rank over sorted values. The metrics are those of the workflow 'access-approvals': only items of that
// workflow count (an item's workflow comes from its source; a copy of the workflow has its own items).

const metricDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s == null ? '' : s).trim()); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
const metricYmd = ms => new Date(ms).toISOString().slice(0, 10);
// nearest-rank percentile; null without values
const nearestRank = (values, p) => { if (!values.length) return null; const v = [...values].sort((a, b) => a - b); return v[Math.max(1, Math.ceil(p * v.length)) - 1]; };

// The counted entry that closed request `r`, or null while it is open
function closingEntry(c, r) {
  const counted = (c.counted || {})[r.key] || [];
  for (let i = 0; i < counted.length; i++) {
    const t = stageTally({ ...c, counted: { [r.key]: counted.slice(0, i + 1) } }, r.workflowId || WORKFLOW, 'decide', r.key, r.defVersion);
    if (t.rejected) return { ...counted[i], decision: 'rejected' };
    if (t.approvals >= t.need) return { ...counted[i], decision: 'approved' };
  }
  return null;
}

const WORKFLOW = 'access-approvals';
const ofWorkflow = xs => (xs || []).filter(x => (x.workflowId || WORKFLOW) === WORKFLOW);

export function metrics(c, view, now, { days = 90, months = 6 } = {}) {
  const end = now.getTime(), start = end - days * DAY;
  const requests = ofWorkflow(view.requests), rotations = ofWorkflow(view.rotations);
  const closed = requests.map(r => {
    const d = closingEntry(c, r);
    const time = d && Date.parse(isoTime(d.at));
    if (!d || isNaN(time)) return null;
    const from = metricDay(r.requestedAt), to = metricDay(new Date(time).toISOString());
    const people = new Set(((c.touch || {})[r.key] || []).map(x => x.personId)).size;
    return { r, d, time, month: metricYmd(time).slice(0, 7), days: from == null ? null : Math.max(0, Math.round((to - from) / DAY)), people };
  }).filter(Boolean);
  const inPeriod = closed.filter(x => x.time >= start && x.time <= end);
  const durations = xs => xs.map(x => x.days).filter(x => x != null);

  const openByAge = { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 0 };
  requests.filter(r => r.status === 'pending' && r.local.state !== 'approved' && r.local.state !== 'rejected').forEach(r => {
    if (typeof r.age !== 'number' || isNaN(r.age)) return;   // no readable requestedAt: no age, no bucket
    const a = r.age;
    openByAge[a <= 2 ? '0-2' : a <= 7 ? '3-7' : a <= 14 ? '8-14' : '15+']++;
  });

  const dueRotations = rotations.filter(r => r.due);
  const overdue = dueRotations.filter(r => r.bucket === 'overdue').length;

  const b = (c.settings || {}).baselineDaysToDecision;
  const baseline = b == null || b === '' || !isFinite(Number(b)) ? null : Number(b);

  const nowDate = new Date(end);
  const monthList = [];
  for (let i = months - 1; i >= 0; i--) {
    const month = metricYmd(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - i, 1)).slice(0, 7);
    const these = closed.filter(x => x.month === month);
    monthList.push({ month, decided: these.length, medianDaysToDecision: nearestRank(durations(these), 0.5) });
  }

  return {
    workflow: WORKFLOW,
    period: { from: metricYmd(start), to: metricYmd(end), days },
    decided: {
      total: inPeriod.length,
      approved: inPeriod.filter(x => x.d.decision === 'approved').length,
      rejected: inPeriod.filter(x => x.d.decision === 'rejected').length,
      viaFlow: inPeriod.filter(x => x.d.via === 'flow').length,
      viaTool: inPeriod.filter(x => x.d.via === 'tool').length
    },
    daysToDecision: { median: nearestRank(durations(inPeriod), 0.5), p90: nearestRank(durations(inPeriod), 0.9), baseline },
    openByAge,
    peopleInvolved: { median: nearestRank(inPeriod.map(x => x.people), 0.5) },
    rotations: { total: dueRotations.length, overdue, onTimeShare: dueRotations.length ? 1 - overdue / dueRotations.length : null },
    months: monthList
  };
}

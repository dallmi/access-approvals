import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replay } from '../core/replay.js';
import { deriveAccess } from '../core/access.js';
import { execute } from '../core/execute.js';
import { NodeFolderStore } from './folder-store.mjs';
import { newId } from './ids.mjs';
import { VIEWS } from './views.mjs';

// The desk: the layer between the MCP tools and the core. Every call re-reads the folder and replays it; nothing is
// cached. Items are only ever seen through the workflow views; writes go only through core execute().
const DEFAULT_WORKFLOWS = fileURLToPath(new URL('../workflows', import.meta.url));

async function readWorkflows(dir) {
  const names = (await fs.readdir(dir)).filter(n => n.endsWith('.json')).sort();
  return Promise.all(names.map(async n => JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'))));
}

export function openDesk({ root, workflowsDir = DEFAULT_WORKFLOWS, agentName, actFor, clock = () => new Date().toISOString(), views = VIEWS }) {
  const store = new NodeFolderStore(root);

  // every item of every view with its summary; an item belongs to the view registered under its own workflow id, so a
  // view registered twice (or reused for a mirror) never lists an item twice
  const entries = state => Object.entries(views).flatMap(([id, v]) => v.items(state)
    .map(it => ({ it, s: v.summary(it, state), view: v })).filter(e => e.s.workflow === id));

  const desk = {
    async load() {
      const { events, imports, stamps } = await store.readAll();
      const cfg = replay(events, await readWorkflows(workflowsDir), stamps, 'stamp', imports);
      return { cfg, view: deriveAccess(cfg, cfg.imports, new Date(clock())) };
    },

    actor(cfg) {
      const p = cfg.people[actFor];
      if (!p) return { error: 'agent acts for an unknown person' };
      if (!p.email) return { error: 'the person the agent acts for has no e-mail address' };
      return { id: p.id, name: `${agentName} (for ${p.name})`, email: p.email, kind: 'agent' };
    },

    async run(command) {
      const state = await desk.load(), actor = desk.actor(state.cfg);
      if (actor.error) return actor;
      const r = execute(state, actor, command, { now: clock(), newId });
      if (r.error) return { error: r.error };
      const written = [];
      for (const e of r.events) written.push(await store.writeEvent({ ...e, actor: { kind: 'agent', name: agentName, for: actFor } }));
      return { written };
    },

    listWorkflows: cfg => Object.entries(cfg.workflows).map(([id, w]) => ({
      id, name: w.current.name, origin: w.current.origin, version: w.versions.length, viewable: !!views[id],
      stages: w.current.stages.map(s => ({ id: s.id, name: s.name, required: s.required }))
    })),

    listItems(state, { workflow, kind, state: st, assignedTo, overdue, limit = 50 } = {}) {
      const rows = entries(state).filter(({ it, s, view }) =>
        (!workflow || s.workflow === workflow) && (!kind || s.kind === kind) && (!st || s.state === st)
        && (!assignedTo || s.assignedTo === assignedTo)
        && (overdue == null || !!(view.overdue && view.overdue(it, state)) === !!overdue));
      return { total: rows.length, items: rows.slice(0, limit).map(r => r.s) };
    },

    getItem(state, key) {
      const e = entries(state).find(x => x.s.key === key);
      if (!e) return { error: 'unknown item' };
      return e.view.detail(e.it, state);
    },

    // the principal's items: the agent can point to them, it cannot decide them
    myQueue(state) {
      const now = clock();
      return entries(state).filter(({ it, view }) => view.canDecide(it, state, actFor, now)).map(r => r.s);
    }
  };
  return desk;
}

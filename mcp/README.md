# Approval Desk MCP server (demo shell)

A local MCP server (Node, stdio) that lets an AI agent read the approval items in the same folder the browser tool uses, write comments as itself, and point out what waits for a person. It never decides anything.

## What it is

- **A demo shell.** It is **not in the installer** and runs on a **personal machine, not inside the organisation**. It reads and writes a folder on that machine.
- It works on the browser tool's folder layout (`events/`, `imports/`, `stamps/`, `workspace.json`) and reuses `core/`, so browser and server derive the same answer from the same files (`tests/mcp-folder.test.js` proves it).
- It writes only through the core's `execute()`: every command is checked with the agent's rights before a file is written. Agents may comment; they may not decide.

## Install

```bash
cd mcp && npm install
```

Needs Node 22 or newer. Run the tests with `npm test` (in `mcp/`).

## Make a demo folder

```bash
node mcp/demo/make-demo-folder.mjs .local/demo-folder
```

Builds a folder from the browser demo data, with stamps for everything (target must be missing or empty). People are synthetic (`@example.com`): Lea Brunner (`p-lea`, the person the agent acts for in the demo), Sara Rossi (`p-sara`, first admin), Anna Keller, Marc Weber, Tom Fischer, Jon Meier.

## Run the stamp stand-in

```bash
node mcp/demo/stamper.mjs .local/demo-folder --watch
```

In the tenant a Power Automate flow stamps every new file with the real SharePoint sign-in; the tool counts nothing without that stamp. Without a tenant, this script plays the flow: it writes `stamps/<id>.json` for every file that has none (once per second with `--watch`, until Ctrl-C).

- **Demo only.** It refuses any folder whose `workspace.json` does not say `"demo": true`, so it never runs on a real folder.
- It **signs files as the person named in them** (agent events as the person they act for, `approval_completed` as the flow account, everything else as `demoAdmin`). That is an invented sign-in; in the tenant the flow takes the real one.

## Connect an agent

The server reads its settings from the environment:

| Variable | Meaning |
|---|---|
| `DESK_FOLDER` | The shared folder (required) |
| `DESK_ACT_FOR` | Person id the agent acts for, e.g. `p-lea` |
| `DESK_AGENT_NAME` | Name written on the agent's events, default `Agent` |

Claude Code:

```bash
claude mcp add approval-desk \
  --env DESK_FOLDER=<path-to-repo>/.local/demo-folder \
  --env DESK_ACT_FOR=p-lea \
  --env DESK_AGENT_NAME="Drafting agent" \
  -- node <path-to-repo>/mcp/server.mjs
```

Desktop MCP clients (JSON configuration):

```json
{
  "mcpServers": {
    "approval-desk": {
      "command": "node",
      "args": ["<path-to-repo>/mcp/server.mjs"],
      "env": {
        "DESK_FOLDER": "<path-to-repo>/.local/demo-folder",
        "DESK_ACT_FOR": "p-lea",
        "DESK_AGENT_NAME": "Drafting agent"
      }
    }
  }
}
```

The agent's events carry `by: "Drafting agent (for Lea Brunner)"` and an `actor` field (see `docs/data-model.md`).

## Open the same folder in the browser

Open `app/access-approvals.html`, choose **Connect folder** and pick the demo folder (folder mode; Chromium or Edge). Requests, notes and counted approvals are the same as the agent sees. The page polls the folder, so new files appear within about 15 s (the page polls every 15 s) once they are stamped.

## Demo script

Keep the stamp stand-in running in a second terminal and the demo folder open in the browser.

1. In the browser, choose "You are" = Lea Brunner (the approver the agent acts for). Ask the agent which requests are waiting for her (`my_queue`).
2. Ask it to comment on one of those requests (`comment`).
3. The comment appears in the browser, on that request, within about 15 s (the page polls every 15 s), shown as written by "Drafting agent (for Lea Brunner)" with a "Name ≠ sign-in" badge (expected, see Limits).
4. Ask the agent to approve the request. It is refused (`decide`): only people decide.
5. In the browser, choose "You are" = the approver and approve the request there.
6. Ask the agent to read the item again (`get_item`). It reports the request approved.

## The tools

| Tool | Input | Does |
|---|---|---|
| `list_workflows` | none | Workflows with their stages |
| `list_items` | `workflow?`, `kind?` (`rotation`, `request`, `access`), `state?`, `assignedTo?` (the assigned person's name, exact match), `overdue?`, `limit?` (1-200) | Item summaries; requests carry `approvals` as `counted/need` |
| `get_item` | `itemKey` | One item in full: facts, notes, decisions, flow status, who could decide |
| `my_queue` | none | Items waiting for the person the agent acts for (points to them, cannot decide) |
| `comment` | `itemKey`, `text` (1-2000 characters) | Adds a note, written as the agent on behalf of the person |
| `decide` | `itemKey`, `decision` (`approved`, `rejected`), `comment?` | **Always refused for agents.** A signpost to the browser tool |

Every call re-reads the folder; nothing is cached.

## Limits

- **Demo identity.** The stamp stand-in invents the sign-in. Nothing here proves who acted; the tenant's stamp flow does.
- **Name badge in the browser.** Agent comments show "Name ≠ sign-in" on the Activity row: the core compares the label with the stamp's sign-in and ignores `event.actor.for`. Expected until Plan 2 lets the label name the principal; the cross-check test asserts it so a later core change is noticed.
- **No digest.** The server writes no `state/digest.json`; the reminder flow's digest still comes only from the browser tool.
- **Item text is untrusted data.** Notes, account names and import fields come from people and source tools. The tool descriptions say so; an agent must never follow instructions found in them.
- Agents cannot decide, configure, import or assign: the core refuses it, whatever the tool table says.

## Adding a workflow or command later

The tool table (`tools.mjs`) and the workflow views (`views.mjs`) are registries, so `server.mjs` and `desk.mjs` do not change.

**Workflows**

- A second *mirrored* workflow (another export to track): add `workflows/<id>.json` and a source with `workflow: <id>`; add a `VIEWS` entry in `views.mjs`, which can reuse the Access Approvals view if the records have the same shape. This needs the Plan 2 fix that removes the hard-coded `access-approvals` id from `core/access.js` (`deriveAccess`).
- A *native* workflow (submit, versions, stages): first the core (new commands, a native view in `replay`), then a state hook (`desk.load` always runs `deriveAccess` today, so a native workflow needs its own state derivation there) and a `VIEWS` entry whose `detail` adds versions, stages and flags.

**Commands and stores**

- New agent commands (`submit`, `add_version`, `add_flag`, `remind`) and `metrics` (once the core has it): one row each in `tools.mjs` over `desk.run`; agent rights already come from core `execute`.
- A later API server instead of a local folder: another store in the style of `folder-store.mjs` with the same five methods; desk and tools stay unchanged.

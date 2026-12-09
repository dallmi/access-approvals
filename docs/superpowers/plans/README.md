# Approval Desk — Plans

Status: 2026-12-09. Start here when picking up work on the Approval Desk.

**Spec (source of truth):** [`../specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md), approved. Section 7 lists the delivery steps; each plan below implements some of them.

**How to start a plan:** a plan marked *written* is executed with `superpowers:subagent-driven-development` (or `superpowers:executing-plans`). A plan marked *to write* is first written with `superpowers:writing-plans` from the spec sections named here, in the style of Plan 1, saved as `docs/superpowers/plans/YYYY-MM-DD-approval-desk-plan-N-<topic>.md`, and this table is updated.

## Overview

| Plan | Delivers | Spec | Depends on | Status |
|---|---|---|---|---|
| 1 | Core extracted from the prototype with parity; workflow definitions; verified identity from stamp files; validation on replay; admins; command layer; config UI per workflow | 5.1, 5.2 (mirrored), 5.5, 5.6, 5.7 (commands used by the UI), 5.8, 5.9; step 1–2 | — | **done** (merged 2026-12-09): [`2026-12-09-approval-desk-plan-1-core-identity-config.md`](2026-12-09-approval-desk-plan-1-core-identity-config.md) |
| 2 | Native workflows: submit, versions, ordered stages with conditions, re-approval, comments, flags; press-release definition with demo data; `version`/`stage` in the Power Automate hand-off; per-workflow digest section and reminders; metrics (cycle time, rounds, hand-offs, time per stage) in UI and digest; built-in role "Importer" — only its holders' imports are trusted (spec §10, decided 2026-12-09); the deferred Plan 1 items listed in the Plan 1 ledger triage | 5.2 (native), 5.3, 5.4, 5.7 (all commands), 5.11, *Reminders*; step 3–4 | Plan 1 complete | to write |
| 3 | MCP server (Node, stdio) exposing the commands as tools, on a local folder in the synced-folder layout, with a demo dataset and a scripted demo (agent submits, person approves in the UI, agent adds a version, approvals restart) | 5.10, 5.7; step 5 | Plan 1 complete; the native-workflow part of the demo needs Plan 2 | **written**: [`2026-12-09-approval-desk-plan-3-mcp-server.md`](2026-12-09-approval-desk-plan-3-mcp-server.md) — Part A (Tasks 1–5) can start now; Part B (Tasks 6–7) after Plan 2 is merged |
| 4 | Rename to *approval-desk*: repository, local folder, app and installer file names, titles, docs, inventory entries outside the repo. Storage names stay | 9; step 6 | Plans 1–3 merged | to write |

## What can run in parallel

- **Plan 1 is done.** Its final review left deferred items (spec 5.6 wording vs. the stamp-body rule, flow trigger concurrency 1, small UI items); Plan 2 picks them up.
- **Inside Plan 1: nothing.** Each task builds on the previous task's interfaces (build → golden → core → definitions → identity → rules → admins → commands → UI).
- **Plans 2 and 3 in parallel**, once Plan 1 is merged, each in its own git worktree:
  - Plan 3 starts with the Plan 1 commands (Access Approvals: list, get, decide refused for agents, comment, assign, send to flow) and adds the native commands (`submit`, `add_version`, `add_flag`) after Plan 2 is merged.
  - Both touch `core/execute.js`: Plan 2 adds commands, Plan 3 only reads the command list. Merge Plan 2 first.
- **Plan 4 last**, alone: it moves paths every other plan uses.
- **Manual work alongside Plan 1** (no agent needed): set up the identity stamp flow and the `stamps/` permissions in the real SharePoint site once `power-automate/identity-stamp-flow.md` exists (Plan 1, Task 5); collect the real press-release process for Plan 2.

## Rules for every agent working on these plans

- Read the spec and the repository `README.md` first; `docs/data-model.md` for the data.
- One plan per branch or worktree; do not change files another running plan owns (`app/` and `core/` during Plan 1).
- The repository is public: `scripts/check_public_safe.sh` runs in the pre-commit hook; synthetic people only.
- Generated files (`app/access-approvals.html` from Plan 1 on, `install_access_approvals.py`) are rebuilt, never edited by hand.

## Open inputs

- Real press-release approval process (who submits, which stages, where the back-and-forth happens) — needed for Plan 2's default definition; until then the assumption in spec 5.3 stands.
- Exports from the real source tools — still none (README, *Real environment*).

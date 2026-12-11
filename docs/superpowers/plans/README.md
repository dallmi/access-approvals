# Approval Desk — Plans

Status: 2026-12-09. Start here when picking up work on the Approval Desk.

**Spec (source of truth):** [`../specs/2026-12-09-approval-desk-design.md`](../specs/2026-12-09-approval-desk-design.md), approved. Section 7 lists the delivery steps; each plan below implements some of them.

**How to start a plan:** a plan marked *written* is executed with `superpowers:subagent-driven-development` (or `superpowers:executing-plans`). A plan marked *to write* is first written with `superpowers:writing-plans` from the spec sections named here, in the style of Plan 1, saved as `docs/superpowers/plans/YYYY-MM-DD-approval-desk-plan-N-<topic>.md`, and this table is updated.

## Overview

| Plan | Delivers | Spec | Depends on | Status |
|---|---|---|---|---|
| 1 | Core extracted from the prototype with parity; workflow definitions; verified identity from stamp files; validation on replay; admins; command layer; config UI per workflow | 5.1, 5.2 (mirrored), 5.5, 5.6, 5.7 (commands used by the UI), 5.8, 5.9; step 1–2 | — | **done** (merged 2026-12-09): [`2026-12-09-approval-desk-plan-1-core-identity-config.md`](2026-12-09-approval-desk-plan-1-core-identity-config.md) |
| 2 | Access Approvals hardening and value: built-in role "Importer" — only its holders' imports are trusted (spec §10); metrics for Access Approvals in UI and digest (5.11 as far as it applies: time from request to decision, open items by age, hand-offs); the deferred Plan 1 items from the Plan 1 ledger triage; remove the hard-coded `access-approvals` id from `deriveAccess` (core/access.js) so a second workflow needs no core change; identity: `namedPerson` honours `event.actor.for` for agent events, so agent events show no "Name ≠ sign-in" badge (found in Plan 3 final review). **Native workflows and the press release are deferred** (spec §10, decided 2026-12-09) | 5.5, 5.6, 5.11, §10 | Plan 1 complete | **done on branch `approval-desk-plan-2` (2026-12-09)**: [`2026-12-09-approval-desk-plan-2-access-approvals-value.md`](2026-12-09-approval-desk-plan-2-access-approvals-value.md) |
| 3 | MCP server (Node, stdio) for Access Approvals: read tools, comment, the refused `decide`; tool table and workflow views as registries so later workflows plug in; demo folder with a stamp stand-in; browser cross-check on the same folder; scripted demo | 5.10, 5.7; step 5 (Access Approvals part) | Plan 1 complete | **done on branch `approval-desk-plan-3`, 2026-12-09** (merge pending): [`2026-12-09-approval-desk-plan-3-mcp-server.md`](2026-12-09-approval-desk-plan-3-mcp-server.md) |
| 5 | **First priority (decided 2026-12-10).** Use case 1: password-rotation reminders for the social-media accounts from the CyberArk and AGNES exports. Row filter per source, community on rotation items (SAFE join or mapping table), recipients per community from the Access records, per-community digest + weekly reminder flow with send log, rotation-rule settings, freshness guard | [`../../use-cases/social-media-password-rotation.md`](../../use-cases/social-media-password-rotation.md) | Plans 1–2 | stage 1 done and **merged into main** (2026-12-10; weekly flow via the flow factory, `power-automate/definitions/rotation-reminder.json`); stage 2 (Tasks 6–8) **replaced by Plan 6** (decided 2026-12-11; no AGNES join needed): [`2026-12-10-approval-desk-plan-5-rotation-reminders.md`](2026-12-10-approval-desk-plan-5-rotation-reminders.md) |
| 6 | Rotation reminders to people: recipient lists (kind `recipient`), HR people directory (kind `directory`), recipient rule from last modifier / owner GPN, recipient groups, *Reminder to* column and people picker, per-person mails with team mailbox in CC, test switch and coverage | [`../specs/2026-12-11-reminder-recipients-design.md`](../specs/2026-12-11-reminder-recipients-design.md) | Plan 5 stage 1 | **done on branch `reminder-recipients`, 2026-12-11, merge pending**: [`2026-12-11-reminder-recipients.md`](2026-12-11-reminder-recipients.md) |
| 4 | Rename to *approval-desk*: repository, local folder, app and installer file names, titles, docs, inventory entries outside the repo. Storage names stay | 9; step 6 | Plans 1–3 merged | to write |
| later | Native workflows (submit, versions, stages, re-approval, flags) and the press-release definition; MCP tools `submit`, `add_version`, `add_flag`, `remind` as rows in the Plan 3 tool table | 5.2 native, 5.3, 5.4; step 3 | value proven; real process known | parked |

## What can run in parallel

- **Plan 1 is done.** Its final review left deferred items (spec 5.6 wording vs. the stamp-body rule, flow trigger concurrency 1, small UI items); Plan 2 picks them up.
- **Inside Plan 1: nothing.** Each task builds on the previous task's interfaces (build → golden → core → definitions → identity → rules → admins → commands → UI).
- **Plans 2 and 3 in parallel**, each in its own git worktree: Plan 3 lives in `mcp/` and only reads `core/`; Plan 2 owns `core/` and `app/`. Either can merge first; after both, run `npm test` in `mcp/` once more.
- **Plan 4 last**, alone: it moves paths every other plan uses.
- **Manual work alongside Plan 1** (no agent needed): set up the identity stamp flow and the `stamps/` permissions in the real SharePoint site once `power-automate/identity-stamp-flow.md` exists (Plan 1, Task 5); collect the real press-release process for Plan 2.

## Rules for every agent working on these plans

- Read the spec and the repository `README.md` first; `docs/data-model.md` for the data.
- One plan per branch or worktree; do not change files another running plan owns (`app/` and `core/` during Plan 1).
- The repository is public: `scripts/check_public_safe.sh` runs in the pre-commit hook; synthetic people only.
- Generated files (`app/access-approvals.html` from Plan 1 on, `install_access_approvals.py`) are rebuilt, never edited by hand.

## Open inputs

- Real press-release approval process — not expected soon; native workflows are parked until the tool has proven its value (spec §10, 2026-12-09).
- Exports from the real source tools — the column catalogue of the first two (CyberArk Power BI report, AGNES entitlements) is known since 2026-12-10, but no files yet: [`../../use-cases/social-media-password-rotation.md`](../../use-cases/social-media-password-rotation.md). That use case is the first real workload; its tool changes (row filter, community join, per-community digest, send log) need a plan.

---
id: TASK-17.2.4.2
title: Expose the recursive task service over daemon RPC
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 01:01'
updated_date: '2026-09-16 17:33'
labels: []
dependencies:
  - TASK-17.2.4.1
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.4
type: feature
ordinal: 17090
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the read-only recursive task service into daemon startup, tasks.list/get/stop capability gating, provider refresh triggers and revisioned notifications. Guard behind the approved feature flag. Stop remains capability-rejected until nested control is implemented.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Flag-enabled list/get serve actual Claude and Codex task projections; flag-disabled or failed registry startup never advertises support
- [x] #2 Invalid requests and cursors yield actionable errors, and stop cannot mutate read-only tasks
- [x] #3 Provider changes refresh interested clients and reconnect recovers stable identities without reviving stale controls; existing session tests remain green
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Initialize a feature-flagged registry/service before listening; suppress capabilities on initialization failure. 2. Resolve roots through existing session storage and read-only Claude/Codex adapters; validate tasks.list/get/stop with explicit errors. 3. Track per-connection queried roots, refresh only interested roots on provider signals and bounded periodic checks, publish revisioned events, and drain on close. 4. Exercise real WebSocket RPC with isolated Claude fixtures and injected Codex metadata, flag/startup errors, cursor/reconnect stability, no mutation, and compatibility.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex agent: task_rpc; plan confirmed: feature-gate startup, resolve roots against session storage, expose validated read-only RPC with interested-root refresh/event wiring, then verify WS fixture coverage and daemon types.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex agent: task_rpc; verified daemon task-tree boundary checkpoint: flag/startup failure capability suppression, actual Claude sidecar list, strict list/get/stop validation, read-only stop rejection, per-connection interests and coalesced lifecycle/poll refresh. pnpm -r build passed; focused task-tree/task-service/task-registry Vitest: 22 passing.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex agent: task_rpc; second checkpoint adds recursive real Claude fixture root→A→B and provider lifecycle implementation: child Codex thread/deleted removes matching cached identity only across interested roots; archive retained; lifecycle notifications invalidate/coalesce interested refreshes. pnpm -r build and focused 22 tests passing.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex agent: task_rpc; repaired Codex lifecycle regression and replaced transient deletion cache with TaskService.removeByIdentity queued behind refresh; focused daemon tsc and task-service (13 tests) pass.

[] executor: codex agent: task_rpc_acceptance; starting isolated WS acceptance harness/tests only in codex/m3-task-rpc-tests.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex agent: task_rpc_acceptance; merged production checkpoint a8257b5 for WS acceptance verification. Focused tests currently expose error-code and lifecycle regressions pending test diagnosis/source follow-up.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Root independently reviewed final source and fixture matrix, then ran pnpm build and pnpm -r test: 2161 passed, 4 existing skips. Four WS tests cover real Claude nested transcripts, injected Codex metadata/lifecycle, errors, revisions, archive/deletion, restart and disconnect. Earlier empty-bracket acceptance note belongs to this session and agent task_rpc_acceptance. No live-provider manual acceptance or user daemon restart performed; controls remain rejected.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 01:18
---
executor: codex; session: 01a078fb-e803-7760-88fb-34eaf37d5dce; starting: isolated flag-gated task RPC integration after service passed full suite.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Integrated flag-gated recursive tasks.list/get and revisioned updates, actual provider discovery adapters, restart-safe registry identity and exact queued Codex removal. Disabled/corrupt startup suppresses capability; tasks.stop is read-only rejected. Root build and all 2161 tests passed, 4 existing skips.
<!-- SECTION:FINAL_SUMMARY:END -->

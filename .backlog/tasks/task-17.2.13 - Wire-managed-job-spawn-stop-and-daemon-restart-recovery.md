---
id: TASK-17.2.13
title: Wire managed job spawn stop and daemon restart recovery
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.11
  - TASK-17.2.12
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17180
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Integrate managed supervisors with jobs.spawn/stop and daemon lifecycle under doc-1 sections 5, 8, 13 and 14. Own RPC orchestration and daemon retirement; supervisor internals belong to the preceding task. Coordinate with TASK-56 without broadening its automatic-upgrade policy.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Spawn/list/get/stop exposes verified transitions and errors, enforces resource ceilings and rejects invalid requests before process side effects.
- [x] #2 Startup reconciles surviving supervisors; absent or mismatched identity becomes lost, temporarily unverifiable identity remains unknown, and no replacement PID is signalled.
- [x] #3 Live managed jobs count as busy for ordinary/when-idle daemon retirement; forced daemon shutdown leaves supervisors recoverable.
- [x] #4 Integration tests cover turn completion, concurrent/idempotent stop, failed launch, restart with continuing output, and authenticated supervisor reconnection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete TASK-17.2.13.1: authenticated supervisor-owned output access and safe daemon read routing. 2. Complete TASK-17.2.13.2: managed spawn/stop, startup reconciliation and busy/forced retirement. 3. Independently verify integration and each parent acceptance criterion before finalization.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] executor codex; agent /root. Split existing integration scope into TASK-17.2.13.1 supervisor-owned output access and TASK-17.2.13.2 lifecycle RPC/recovery/retirement. Review of .12 established that daemon JobOutputStore must not load/compact live supervisor-owned output; this requires its own verified checkpoint before spawn integration. Scope and parent acceptance unchanged.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Verified session checkpoint: .11, .12 and .13.1 are Done and merged; full workspace build/tests passed 2260 with four existing skips. Stopping this session at the completed .13.1 boundary for context preservation. Parent remains In Progress because .13.2 public spawn/stop/startup reconciliation/retirement is not started. No uncommitted implementation or active worktree will remain. Continue with .13.2, then .14/.15 and .16; no further permission required by the original user instruction, subject to explicit existing acceptance gates.

[01a08308-3c5a-76b2-98b8-e9bd21015776] Parent acceptance rollup: both children are Done and their implementation ancestry is present on main (output checkpoint 5962952 and lifecycle merge 62cefba). AC1: managed-jobs and jobs-rpc tests prove validated spawn/list/get/idempotent stop, active/retained/concurrent limits and approved errors. AC2: supervisor identity and nonce-binding tests plus manager recovery tests prove authenticated reconnection, lost versus unknown evidence and rejection of replacement identities. AC3: managed-jobs-rpc exercises both busy predicates, actual IdleGovernor retirement and forced-shutdown recovery. AC4: three real RPC acceptance tests cover initiating runner completion, invalid-interpreter launch failure, concurrent stop and new output beyond the pre-shutdown cursor. Reviewed preserved root build/test logs: 2276 passed, four existing skips with bounded concurrency; main build passed. This is a bookkeeping rollup of existing objective verification, with no code changes or new test run. TASK-56 policy remains unchanged; adoption, manual delivery and final substrate acceptance remain 17.2.14–17.2.16.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:19
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-08 21:20
---
executor: codex; session: 01a082ce-c3d2-7080-951a-3fb9ebd97286; agent: /root. Starting supervised output access checkpoint .13.1 after verified .11 and .12 integration.
---

created: 2026-09-10 23:43
---
executor: codex; session: 01a08308-3c5a-76b2-98b8-e9bd21015776; agent: /root; completing parent rollup from verified, merged subtasks at user request.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08308-3c5a-76b2-98b8-e9bd21015776] Completed through TASK-17.2.13.1 and TASK-17.2.13.2: supervisor-owned output, managed spawn/stop with limits, authenticated restart recovery and daemon retirement protection. Integrated on main through 62cefba; independently verified build and 2276 tests passed with four existing skips. All four parent acceptance criteria are satisfied.
<!-- SECTION:FINAL_SUMMARY:END -->

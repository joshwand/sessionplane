---
id: TASK-17.2.13
title: Wire managed job spawn stop and daemon restart recovery
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 21:38'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.11
  - TASK-17.2.12
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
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
- [ ] #1 Spawn/list/get/stop exposes verified transitions and errors, enforces resource ceilings and rejects invalid requests before process side effects.
- [ ] #2 Startup reconciles surviving supervisors; absent or mismatched identity becomes lost, temporarily unverifiable identity remains unknown, and no replacement PID is signalled.
- [ ] #3 Live managed jobs count as busy for ordinary/when-idle daemon retirement; forced daemon shutdown leaves supervisors recoverable.
- [ ] #4 Integration tests cover turn completion, concurrent/idempotent stop, failed launch, restart with continuing output, and authenticated supervisor reconnection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete TASK-17.2.13.1: authenticated supervisor-owned output access and safe daemon read routing. 2. Complete TASK-17.2.13.2: managed spawn/stop, startup reconciliation and busy/forced retirement. 3. Independently verify integration and each parent acceptance criterion before finalization.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] executor codex; agent /root. Split existing integration scope into TASK-17.2.13.1 supervisor-owned output access and TASK-17.2.13.2 lifecycle RPC/recovery/retirement. Review of .12 established that daemon JobOutputStore must not load/compact live supervisor-owned output; this requires its own verified checkpoint before spawn integration. Scope and parent acceptance unchanged.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Verified session checkpoint: .11, .12 and .13.1 are Done and merged; full workspace build/tests passed 2260 with four existing skips. Stopping this session at the completed .13.1 boundary for context preservation. Parent remains In Progress because .13.2 public spawn/stop/startup reconciliation/retirement is not started. No uncommitted implementation or active worktree will remain. Continue with .13.2, then .14/.15 and .16; no further permission required by the original user instruction, subject to explicit existing acceptance gates.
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
<!-- COMMENTS:END -->

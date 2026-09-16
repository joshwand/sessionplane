---
id: TASK-17.2.4.1
title: Coordinate recursive task discovery and durable projections
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 01:00'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.4
type: feature
ordinal: 17080
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Read-only task-tree service joining provider discovery to the registry. Serialize per-root refresh, preserve known facts when sources are incomplete, avoid no-op event churn, and expose list/get plus explicit provider removal. No WebSocket/server wiring in this checkpoint.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Concurrent refreshes cannot publish stale or partially applied task snapshots
- [x] #2 Partial historical evidence cannot erase verified ancestry or fabricate descendant completion
- [x] #3 Repeated unchanged discovery does not churn task revisions and provider removal retains referenced ancestors
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add an injectable discovery coordinator over the initialized registry, with serialized root refresh and snapshot-safe reads. 2. Preserve verified facts on partial history and suppress unchanged observations. 3. Test concurrency, incomplete sources, removal, and persistence failures; independently review and verify before integration.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] task_service: verified isolated worktree; implementing injected provider-independent coordinator with root serialization, durable reconciliation, and read gating.

[01a078fb-e803-7760-88fb-34eaf37d5dce] task_service: implemented injected root-serialized coordinator, reload-safe no-op reconciliation, evidence-safe partial merging, cursor-safe reads, explicit removal, committed event subscription, and close/drain. Verified daemon task-service + registry focused suite (19 tests) and TypeScript compile.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Root review fixed internal snapshot eviction and coverage restoration on changed complete scans. Combined provider/service workspace build and full suite independently pass: 2152 tests, 4 skipped. Reconciliation is serialized/gated, not an atomic rollback across multiple persisted observations.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 01:09
---
executor: codex; session: 01a078fb-e803-7760-88fb-34eaf37d5dce; starting: provider-independent read-only task service while Codex adapter review concludes.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Implemented read-only task coordinator, provider identity/coverage lookups, stable snapshots, no-op write suppression, partial evidence preservation, explicit removal and close/drain. Nine service regressions and 2152 workspace tests pass.
<!-- SECTION:FINAL_SUMMARY:END -->

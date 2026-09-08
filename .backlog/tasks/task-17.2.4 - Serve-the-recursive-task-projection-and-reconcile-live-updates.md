---
id: TASK-17.2.4
title: Serve the recursive task projection and reconcile live updates
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 00:20'
updated_date: '2026-09-08 01:22'
labels: []
dependencies:
  - TASK-17.2.3
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 80000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Integrate recursive task discovery and the durable registry with daemon list/get RPCs, revisioned notifications and truthful capability reporting. Nested mutation controls remain a subsequent increment.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task list/get return provider-backed recursive projections with bounded snapshot pagination
- [ ] #2 Updates, removals and reconnect reconciliation preserve execution identity and independent descendant state
- [ ] #3 Capabilities and unsupported controls are honest and existing session APIs remain compatible
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete provider-independent task service in TASK-17.2.4.1. 2. Wire initialized service and actual provider adapters into gated RPC/events in TASK-17.2.4.2. 3. Review and verify complete workspace without enabling stop controls or modifying legacy task APIs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Adversarial cross-layer review found omitted live observations could retain stale live/control claims after partial discovery. Applying a bounded service/registry safety correction in an isolated worktree while RPC wiring proceeds; retain lineage/state, expire observation/control only.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 01:12
---
executor: codex; session: 01a078fb-e803-7760-88fb-34eaf37d5dce; starting: service coordination and flag-gated daemon RPC integration.
---
<!-- COMMENTS:END -->

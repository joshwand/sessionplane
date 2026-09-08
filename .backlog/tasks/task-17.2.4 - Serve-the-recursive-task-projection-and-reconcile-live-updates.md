---
id: TASK-17.2.4
title: Serve the recursive task projection and reconcile live updates
status: To Do
assignee: []
created_date: '2026-09-08 00:20'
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

---
id: TASK-17.2.2
title: Persist and project recursive task identity and lineage
status: To Do
assignee: []
created_date: '2026-09-08 00:19'
labels: []
dependencies:
  - TASK-17.2.1
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Daemon task-tree registry foundation: provider-qualified execution identity, durable lineage and paginated snapshots. Provider discovery and server wiring follow in separate increments.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Duplicate sightings retain a stable identity across restart while distinct owners and retries remain separate
- [ ] #2 Nested nodes, unresolved parents, invalid edges and retained ancestor stubs preserve honest independent lifecycle states
- [ ] #3 Bounded snapshot pagination and revisioned updates/removals behave correctly under concurrent changes and restart
<!-- AC:END -->

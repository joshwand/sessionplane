---
id: TASK-17.2.3.1
title: Recover Claude task ancestry from bounded transcript evidence
status: To Do
assignee: []
created_date: '2026-09-08 00:40'
labels: []
dependencies: []
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2.3
type: feature
ordinal: 81000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Produce task-registry observations from root/sidecar transcript evidence. Match Agent/Task spawn tool identities to child sidecars at every depth; leave missing or ambiguous ancestry unresolved. Bound transcript reads and report incomplete source coverage. Server wiring follows separately.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Fixtures recover a root and at least three nested subagents, including sidecars without metadata where result evidence names the child
- [ ] #2 Missing/ambiguous ancestry, truncated reads and unverified completion remain explicitly unknown
- [ ] #3 Identity does not change when parent evidence arrives or the same task is observed again; legacy task projection remains unchanged
<!-- AC:END -->

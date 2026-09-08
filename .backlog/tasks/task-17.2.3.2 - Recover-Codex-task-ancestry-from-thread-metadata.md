---
id: TASK-17.2.3.2
title: Recover Codex task ancestry from thread metadata
status: To Do
assignee: []
created_date: '2026-09-08 00:41'
labels: []
dependencies: []
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2.3
type: feature
ordinal: 82000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Produce task-registry observations from provider thread metadata and explicit agent events, including parentThreadId and legacy source.subAgent.thread_spawn parent IDs. Follow nested ancestry with bounded paginated reads, no guessed roots or automatic thread resume. Server wiring follows separately.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Fixtures recover direct and nested child threads from current and legacy parent evidence without confusing forks or housekeeping agents
- [ ] #2 Unknown status or missing ancestors remain honest and retries/live-history sightings have stable qualified identity
- [ ] #3 Pagination is bounded, missing/unsupported sources mark coverage incomplete, and legacy task projection remains unchanged
<!-- AC:END -->

---
id: TASK-17.2.3
title: Discover recursive task lineage from Claude and Codex evidence
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 00:20'
updated_date: '2026-09-08 00:47'
labels: []
dependencies:
  - TASK-17.2.2
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 79000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Populate the task-tree registry from provider-qualified live and historical evidence, preserving unresolved ancestry and honest discovery coverage. Split Claude and Codex implementation into separate file-bounded checkpoints at execution time.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Provider fixtures demonstrate direct and nested lineage plus duplicate live and historical sightings
- [ ] #2 Unknown parentage, lifetime and missing completion remain explicit rather than inferred from timing
- [ ] #3 Discovery uses bounded transcript reads and does not regress existing Session.tasks projections
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete TASK-17.2.3.1 Claude bounded transcript evidence. 2. Complete TASK-17.2.3.2 Codex metadata evidence. 3. Verify both registry observation adapters and compatibility before daemon integration.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:47
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Provider evidence adapters after verified registry integration.
---
<!-- COMMENTS:END -->

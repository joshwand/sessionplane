---
id: TASK-17.2.1
title: Define the recursive task protocol contract
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 00:18'
updated_date: '2026-09-08 00:19'
labels: []
dependencies: []
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 77000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
First verified increment of the approved recursive task foundation. Define additive identity, parentage, lifetime, control capabilities, paginated task RPCs and events without advertising unimplemented runtime support.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task references and nodes represent arbitrary-depth delegation and unknown provider facts without changing existing task fields
- [ ] #2 Task list/get/stop requests, updates/removals, capability and stable errors match the approved design
- [ ] #3 Type fixtures and workspace build preserve compatibility for existing clients
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect protocol conventions and approved doc-1. 2. Add recursive task types, RPCs/events, optional capability and stable errors without enabling runtime support. 3. Verify type fixtures and full build; review and merge the isolated branch.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:19
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Recursive task contract in isolated worktree; implementation delegated to GPT-5.6-Terra.
---
<!-- COMMENTS:END -->

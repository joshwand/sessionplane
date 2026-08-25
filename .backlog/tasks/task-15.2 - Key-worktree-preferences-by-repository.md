---
id: TASK-15.2
title: Key worktree preferences by repository
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m2
  - worktrees
  - settings
dependencies: []
parent_task_id: TASK-15
type: enhancement
ordinal: 21000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Store worktree preferences by repository identity rather than exact cwd so linked worktrees share the intended preference.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Linked worktrees resolve the same repository-scoped preference
- [ ] #2 Distinct repositories do not leak preferences to each other
- [ ] #3 Existing stored preferences migrate or fall back predictably
<!-- AC:END -->

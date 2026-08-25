---
id: TASK-15.1
title: Honor worktree.baseRef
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
ordinal: 20000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Make worktree creation honor the configured worktree.baseRef rather than silently using an unrelated base.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A configured baseRef is used for new worktrees
- [ ] #2 Invalid or missing refs produce actionable behavior
- [ ] #3 Existing default behavior remains compatible when no baseRef is set
<!-- AC:END -->

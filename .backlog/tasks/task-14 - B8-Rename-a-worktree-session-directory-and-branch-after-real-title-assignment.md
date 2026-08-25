---
id: TASK-14
title: B8 Rename a worktree session directory and branch after real title assignment
status: To Do
assignee: []
created_date: '2026-08-24 06:05'
labels:
  - unscheduled
  - worktrees
  - sessions
dependencies: []
type: enhancement
ordinal: 14000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Consider renaming a worktree session's directory and branch when it gains its real title. Decide behavior for naming collisions, already-pushed branches, and open editor or terminal paths before implementation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Collision behavior is explicitly defined
- [ ] #2 Pushed branches are not renamed without safe, clear user intent
- [ ] #3 Open editor and terminal paths remain valid or the user receives actionable guidance
- [ ] #4 Directory and branch state cannot be left partially renamed
<!-- AC:END -->

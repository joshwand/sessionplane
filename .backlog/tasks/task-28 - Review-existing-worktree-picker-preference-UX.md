---
id: TASK-28
title: Review existing-worktree picker preference UX
status: To Do
assignee: []
created_date: '2026-08-24 06:09'
labels:
  - decision
  - worktrees
  - ux
dependencies: []
type: task
ordinal: 48000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The picker treats Main checkout from a worktree as the repository root to avoid nested worktrees. Stored always/never preferences bypass the picker, and users currently need vsagent.resetWorktreePreference to rediscover it. Review whether that behavior is sufficiently discoverable.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Main checkout semantics are approved or revised
- [ ] #2 Users can discover and reset a stored picker preference
- [ ] #3 Preference bypass cannot unexpectedly create a nested worktree
<!-- AC:END -->

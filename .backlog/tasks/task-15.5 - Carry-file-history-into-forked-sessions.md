---
id: TASK-15.5
title: Carry file history into forked sessions
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m2
  - fork
  - diffs
dependencies: []
parent_task_id: TASK-15
type: enhancement
ordinal: 24000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Ensure a forked session can retain the file-history context needed for existing diff-card behavior without writing to Claude-owned state.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Forked sessions can resolve the intended pre-edit file versions
- [ ] #2 The implementation never writes under ~/.claude
- [ ] #3 Missing history degrades clearly without corrupting the fork
- [ ] #4 Large histories are handled without whole-file buffering
<!-- AC:END -->

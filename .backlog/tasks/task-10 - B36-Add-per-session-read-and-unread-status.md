---
id: TASK-10
title: B36 Add per-session read and unread status
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
labels:
  - later
  - sessions
  - sidebar
dependencies: []
type: enhancement
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Track read/unread state per session in vsagent-owned state. Keep this concern separate from archive state and session filtering.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each session has a vsagent-owned read/unread state
- [ ] #2 New relevant activity marks a session unread
- [ ] #3 Opening or explicitly acknowledging a session marks it read
- [ ] #4 Archive and filtering behavior do not implicitly redefine read state
<!-- AC:END -->

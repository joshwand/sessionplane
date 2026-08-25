---
id: TASK-22
title: B30 Decide status semantics for crashed drivers with live sidecars
status: To Do
assignee: []
created_date: '2026-08-24 06:08'
labels:
  - decision
  - status
  - observer
dependencies: []
type: task
ordinal: 42000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
B30 deliberately elevates only idle to running, never error or exited. Decide whether a crashed driver whose sidecar is still being written should remain reported as dead or gain a distinct representation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex approves the current error/exited behavior or specifies a replacement
- [ ] #2 The chosen state cannot falsely present a dead driver as healthy
- [ ] #3 Automated coverage captures the decided driver-plus-sidecar combination
<!-- AC:END -->

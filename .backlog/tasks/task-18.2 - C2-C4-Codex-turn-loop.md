---
id: TASK-18.2
title: C2-C4 Codex turn loop
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - parity
  - turn-loop
dependencies:
  - TASK-18.1
parent_task_id: TASK-18
type: feature
ordinal: 32000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement incremental feed handling, all 18 ThreadItem types, and every server-request kind after the Codex foundations land.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Incremental feed updates render without waiting for turn completion
- [ ] #2 All 18 ThreadItem types degrade into supported UI or tolerant raw rendering
- [ ] #3 Every server-request kind has an explicit handling path
- [ ] #4 Unknown future input cannot crash transcript rendering
<!-- AC:END -->

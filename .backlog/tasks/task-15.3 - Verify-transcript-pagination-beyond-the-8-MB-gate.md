---
id: TASK-15.3
title: Verify transcript pagination beyond the 8 MB gate
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m2
  - pagination
  - performance
dependencies: []
parent_task_id: TASK-15
type: task
ordinal: 22000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Measure and verify paging behavior beyond the current 8 MB gate before deciding whether to change it. Preserve the hard constraint that no code path reads a whole transcript into one buffer; real transcripts reach 251 MB.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Paging is tested against transcripts beyond 8 MB
- [ ] #2 Memory use remains bounded by byte-offset tail loading
- [ ] #3 Any gate change is justified by measurements
- [ ] #4 Unknown transcript input remains tolerant
<!-- AC:END -->

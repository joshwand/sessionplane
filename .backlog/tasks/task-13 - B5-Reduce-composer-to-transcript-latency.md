---
id: TASK-13
title: B5 Reduce composer-to-transcript latency
type: bug
status: To Do
assignee: []
created_date: '2026-08-24 06:05'
updated_date: '2026-08-26 05:22'
labels:
  - unscheduled
  - composer
  - performance
dependencies: []
ordinal: 13000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
There is noticeable lag from Enter until the composer message appears in the transcript. Measure the round trip before choosing a fix. Do not simply lower the machine-wide watcher polling default: any optimistic echo must coexist with the queue state machine and virtualized height measurement.

Need to add the pending message to the transcript view optimistically / in memory.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Enter-to-visible-message latency is measured in representative hosted and observed sessions
- [ ] #2 The chosen latency target and source of delay are documented
- [ ] #3 The fix preserves queue ordering and avoids duplicate transcript rows
- [ ] #4 Virtualized height measurement remains stable
- [ ] #5 Machine-wide watcher polling is not lowered without separate evidence and approval
<!-- AC:END -->

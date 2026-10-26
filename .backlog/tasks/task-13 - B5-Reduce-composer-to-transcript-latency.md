---
id: TASK-13
title: B5 Reduce composer-to-transcript latency
status: To Do
assignee: []
created_date: '2026-08-24 06:05'
updated_date: '2026-10-26 09:46'
labels:
  - unscheduled
  - composer
  - performance
dependencies: []
type: bug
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[48f21445-4b79-4d74-88a0-6a8fcb27b5b6] executor claude, agent a604ca08b2de11925 (D1a implementer): D1a done on branch worktree-agent-a604ca08b2de11925 (commits 07a4b96, d1299d8, e465353). Added optional clientMessageId to sessions.send/interruptAndSend and ViewMessage send/interruptAndSend; ViewMessage latencyTrace; extension marks E1/E2(+resumed flag)/E3 as one JSON log line; daemon D1/D2 and feed D4 via packages/daemon/src/latency-trace.ts; watchPath onChange(source watch|poll). Flag VSAGENT_TRACE_LATENCY=1. Daemon tests 1263 passed/5 skipped standalone, other packages pass. No polling/debounce values changed. D2 not logged on the interruptAndSend pending-interrupt path (send deferred). Id not passed into Runner.send (D3).
<!-- SECTION:NOTES:END -->

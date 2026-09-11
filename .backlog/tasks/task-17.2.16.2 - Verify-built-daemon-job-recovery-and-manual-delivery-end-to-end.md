---
id: TASK-17.2.16.2
title: Verify built daemon job recovery and manual delivery end to end
status: To Do
assignee: []
created_date: '2026-09-11 00:46'
updated_date: '2026-09-11 00:46'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.16.1
  - TASK-17.2.15
parent_task_id: TASK-17.2.16
ordinal: 17212
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Use the built daemon and supervisor with the isolated fake provider to prove turn-independent job lifetime, daemon restart and output recovery, manual delivery acknowledgement, verified stop and durable terminal/read state. Record complementary nested-provider safety and resource-limit evidence before parent finalization.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Isolated built-daemon scenario proves the lifecycle and durable manual acknowledgement through public RPCs across two restarts.
- [ ] #2 Cleanup only affects fixture-owned processes; provider limitations and independent full-suite evidence are recorded.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:46
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Final acceptance deliverable planned; waiting on manual delivery and executable fake-provider fixture.
---
<!-- COMMENTS:END -->

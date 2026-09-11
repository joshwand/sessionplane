---
id: TASK-17.2.16.2
title: Verify built daemon job recovery and manual delivery end to end
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:46'
updated_date: '2026-09-11 07:40'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] Built fixture81dde8d/9600dbb proves fake initiating-turn independence and supervisor restart lifecycle. Root review rejects current teardown (leaks supervisor on failure/success) and incomplete final sample/feed/secondrestart assertions; worker tasked to fix harness before rerun. Two orphaned supervisors tied to unique fixture worktree were verified/cleaned; no production processes signaled. Acceptance remains unapproved.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:46
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Final acceptance deliverable planned; waiting on manual delivery and executable fake-provider fixture.
---

created: 2026-09-11 07:29
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root starts built-daemon/fake-provider lifecycle acceptance in isolated worktree. First checkpoint proves initiating-turn independence and daemon restart survival; manual delivery assertion added after reviewed RPC integration.
---
<!-- COMMENTS:END -->

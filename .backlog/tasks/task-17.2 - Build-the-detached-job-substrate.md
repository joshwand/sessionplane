---
id: TASK-17.2
title: Build the detached-job substrate
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m3
  - detached
  - daemon
dependencies: []
parent_task_id: TASK-17
type: feature
ordinal: 29000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Create daemon-owned shells and watchers that survive turns, with spawn/list/stop, buffered output and unread watermark, agent sampling, and user-process adoption. Requires an RPC design review with Alex.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex approves the RPC design before incompatible surface changes
- [ ] #2 Jobs can be spawned, listed, and stopped
- [ ] #3 Output is buffered with a durable unread watermark
- [ ] #4 Agent sampling and user-process adoption have explicit ownership and safety behavior
<!-- AC:END -->

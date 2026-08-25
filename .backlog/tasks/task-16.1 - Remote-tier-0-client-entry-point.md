---
id: TASK-16.1
title: Remote tier 0 client entry point
status: To Do
assignee: []
created_date: '2026-08-24 06:06'
labels:
  - m3
  - remote
dependencies: []
parent_task_id: TASK-16
type: feature
ordinal: 25000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a client entry point that connects to a user-specified host, port, and bearer token as the first tier in the web/remote design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A client can connect using host, port, and token
- [ ] #2 Authentication failures are explicit and do not leak the token
- [ ] #3 Existing local daemon discovery continues to work
<!-- AC:END -->

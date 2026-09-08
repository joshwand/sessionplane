---
id: TASK-17.2.8
title: Define the detached process-job protocol contract
status: To Do
assignee: []
created_date: '2026-09-08 03:18'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies: []
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17130
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the process-job types, additive jobs.* requests/events/errors and capability contract approved in doc-1 sections 4, 8, 13 and 14. Recursive TaskNode/TaskRef contracts are already delivered and remain separate. This is the protocol-only checkpoint, not persistence or RPC handlers.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Contract includes job identity, verified ownership, provenance including optional TaskRef, lifecycle, output cursors, reader/sampling state and capability flags.
- [ ] #2 Approved spawn/list/get/read/ack/stop/adopt/manual delivery operations and lightweight revisioned events are represented; unsupported periodic mode stays explicitly gated.
- [ ] #3 Type/contract fixtures cover additive compatibility and job-specific errors; public metadata contains no environment values or secrets.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:19
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

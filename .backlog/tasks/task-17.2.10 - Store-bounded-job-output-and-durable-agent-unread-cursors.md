---
id: TASK-17.2.10
title: Store bounded job output and durable agent unread cursors
status: To Do
assignee: []
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.8
  - TASK-17.2.9
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17150
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver job output storage, bounded cursor reads, retention and per-agent watermarks from doc-1 sections 4.2 and 6. Own the output/reader store only; no process spawn, delivery scheduler or UI acknowledgement behavior is implemented here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Output reads enforce byte/line limits, generation-aware cursors, UTF-8 boundaries and explicit truncation; control/binary output is safely represented.
- [ ] #2 Agent watermarks persist per target session and use compare-and-set; reading output for the UI never acknowledges it.
- [ ] #3 Retention obeys per-job/global ceilings and reports removed unread ranges; tests cover cursor conflicts, restart, invalid cursors and partial writes.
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

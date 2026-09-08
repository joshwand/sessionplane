---
id: TASK-17.2.9
title: Persist detached-job identity and lifecycle records
status: To Do
assignee: []
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.8
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17140
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the durable vsagent-owned job registry from doc-1 sections 4, 5.2 and 14. Own metadata/provenance/lifecycle storage and recovery only; output bytes and process supervision are separate child tasks. Never write into Claude-owned job storage.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Stable job identity, ownership, creation provenance and lifecycle revisions persist atomically across reloads; deletion of an originating session does not erase independent job provenance.
- [ ] #2 Startup handles corrupt/partial records and unknown schema versions without destructive mutation or fabricated live state; revisions and validated task/root relationships remain consistent.
- [ ] #3 Tests cover interrupted writes, schema recovery, immutable snapshots and retained provenance; environment secret values are not persisted or exposed.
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

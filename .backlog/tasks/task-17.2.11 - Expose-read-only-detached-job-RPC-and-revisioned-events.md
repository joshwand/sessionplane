---
id: TASK-17.2.11
title: Expose read-only detached-job RPC and revisioned events
status: To Do
assignee: []
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.9
  - TASK-17.2.10
  - TASK-17.2.4
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17160
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the approved durable stores into read-side jobs.list/get/readOutput/ackOutput, capability detection and job revision/invalidation events. Keep the initial process-job surface feature-gated. This checkpoint enables fixture-backed observation, not process spawning or UI work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 RPC returns bounded store-backed job/output data and durable acknowledgement results with approved errors and validated provenance.
- [ ] #2 Capability/version-skew behavior is explicit; unavailable jobs support is not represented as a verified empty list.
- [ ] #3 Tests cover event coalescing, revisions, stale reads, acknowledgement conflicts and daemon restart recovery without leaking output/env values through diagnostic logs.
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

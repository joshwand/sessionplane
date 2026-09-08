---
id: TASK-17.2.15
title: Deliver manual job samples and feeds with durable acknowledgement
status: To Do
assignee: []
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13
  - TASK-17.2.10
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17200
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement manual/off sampling state and jobs.sample/feedToSession from doc-1 sections 6 and 7. Own bounded message construction and delivery/acknowledgement semantics. Periodic scheduling is a separate gated TASK-17 child, not part of this manual-first milestone.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Manual delivery creates bounded, clearly attributed, visible user-originated context containing job/cursor provenance through an observable accepted send path.
- [ ] #2 Missing/unattached targets are not silently resumed; busy targets use only a verified durable/observable queue contract, otherwise return target-unavailable and preserve unread state.
- [ ] #3 Only successful delivery advances the agent cursor; concurrent sample/feed requests cannot duplicate the acknowledged range and truncation is explicit.
- [ ] #4 Tests cover failed delivery, cursor conflict, target availability and visible transcript payloads; periodic mode remains unavailable until its separate approval gate.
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

---
id: TASK-17.2.15
title: Deliver manual job samples and feeds with durable acknowledgement
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13
  - TASK-17.2.10
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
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
- [x] #1 Manual delivery creates bounded, clearly attributed, visible user-originated context containing job/cursor provenance through an observable accepted send path.
- [x] #2 Missing/unattached targets are not silently resumed; busy targets use only a verified durable/observable queue contract, otherwise return target-unavailable and preserve unread state.
- [x] #3 Only successful delivery advances the agent cursor; concurrent sample/feed requests cannot duplicate the acknowledged range and truncation is explicit.
- [x] #4 Tests cover failed delivery, cursor conflict, target availability and visible transcript payloads; periodic mode remains unavailable until its separate approval gate.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete observable exact-user-message confirmation without requiring a UI subscriber (.15.1). 2. Add durable delivery receipts and reader coordination (.15.2). 3. Construct bounded attributed head/tail context (.15.3). 4. Integrate manual/off sample/feed RPC and verify delivery/ack recovery (.15.4). Each checkpoint is delegated, reviewed, independently tested and merged before parent finalization.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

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

created: 2026-09-11 00:24
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting manual delivery after verified adoption merge; no new product scope or periodic enablement.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; bounded visible manual/off sample/feed delivery integrated through independently verified .15.1-.15.4. Root build and75focused final integration tests pass; earlier formatter9/bridge/receipt verification retained. Durable accepted receipts gate acknowledgement, unavailable targets preserve unread and never resume/queue, truncated context is attributed, periodic mode remains unavailable. Broader built-daemon acceptance remains17.2.16.
<!-- SECTION:FINAL_SUMMARY:END -->

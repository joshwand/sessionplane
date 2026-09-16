---
id: TASK-17.4
title: Enable periodic sampling after visible-delivery acceptance
status: To Do
assignee: []
created_date: '2026-09-08 03:21'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - approval-gated
dependencies:
  - TASK-17.1
  - TASK-17.3
  - TASK-17.2.15
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17
type: feature
ordinal: 17280
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Gated follow-on from doc-1 sections 7 and 16, deliberately outside TASK-17.2's manual-first completion. The overall design is approved, but periodic scheduling must remain off until Alex confirms visible transcript behavior and queue semantics. This task owns scheduling and exposing that supported mode, reusing manual delivery and the dock selector.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Record Alex's explicit periodic-delivery/UX gate approval before enabling this mode; approval of the overall M3 design is not substituted for this separate gate.
- [ ] #2 Scheduling enforces the approved 30-second minimum and 3-minute default, coalesces missed intervals and sends only new output through the verified visible delivery path.
- [ ] #3 Unattached/unavailable targets are not silently resumed; failed delivery preserves unread and concurrent/manual requests do not duplicate cursor ranges.
- [ ] #4 Tests cover timing, reconnect, target availability, concurrent delivery and disabling the schedule; dock state reflects actual backend capability.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:21
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: requested M3 reconciliation; preserves approved UX and delivery gates. To Do, no implementation started. One deliverable per isolated worktree/roughly 40-call brief; shared data ownership is explicit to avoid duplicate implementations.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

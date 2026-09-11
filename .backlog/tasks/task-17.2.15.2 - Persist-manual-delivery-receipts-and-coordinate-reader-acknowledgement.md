---
id: TASK-17.2.15.2
title: Persist manual delivery receipts and coordinate reader acknowledgement
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 00:43'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.10
parent_task_id: TASK-17.2.15
type: feature
ordinal: 17202
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver durable per-job/per-target coordination for TASK-17.2.15 so concurrent sample/feed and explicit acknowledgements cannot duplicate acknowledged output, including across ambiguous delivery, acknowledgement failure and restart.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Dispatch intent and accepted receipts survive restart; uncertain dispatched messages are never automatically resent.
- [ ] #2 Sample/feed and explicit acknowledgement share reader coordination; failed delivery never advances its watermark.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:21
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Split existing manual-delivery scope; durable coordination must preserve ambiguous sends rather than automatically retrying them.
---

created: 2026-09-11 00:43
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting isolated durable receipt coordinator, preserving ambiguity fences and supervisor-owned reader acknowledgement.
---
<!-- COMMENTS:END -->

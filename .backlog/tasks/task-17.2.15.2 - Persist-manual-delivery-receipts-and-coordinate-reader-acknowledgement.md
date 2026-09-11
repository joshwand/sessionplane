---
id: TASK-17.2.15.2
title: Persist manual delivery receipts and coordinate reader acknowledgement
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 01:01'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_rpc. Unmerged receipt checkpoints8f16e9c,e73cbec,d79e51a,d7704c4 compile and7 focused tests pass. Root and independent /root/adopt_service review found incomplete schema/storage validation, final payload bounds, accepted-recovery redispatch and missing fault tests. Hardening commits address schema/bounds/cleanup and accepted recovery; explicit-ack resolution loss, metadata retry semantics and substantive fault coverage remain. Task remains In Progress; not approved or integrated.

[01a08db4-b63a-77c1-acfd-031a000dc684] Further unmerged checkpoints through c381be1:14 focused tests pass, compile clean. Final adversarial /root/acceptance_provider review still blocks parent-directory symlink read, superseded-intent success ambiguity, runtime evidence validation, double dispose and pending metadata overwrite; /root/adopt_rpc fixing with regressions. Earlier service approval covered only receipt-file symlink hardening, not these broader invariants.
<!-- SECTION:NOTES:END -->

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

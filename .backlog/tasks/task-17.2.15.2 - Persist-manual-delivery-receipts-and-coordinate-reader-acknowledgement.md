---
id: TASK-17.2.15.2
title: Persist manual delivery receipts and coordinate reader acknowledgement
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 01:07'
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
- [x] #1 Dispatch intent and accepted receipts survive restart; uncertain dispatched messages are never automatically resent.
- [x] #2 Sample/feed and explicit acknowledgement share reader coordination; failed delivery never advances its watermark.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_rpc. Unmerged receipt checkpoints8f16e9c,2b2cb68,179d70d,102ee71 compile and7 focused tests pass. Root and independent /root/adopt_service review found incomplete schema/storage validation, final payload bounds, accepted-recovery redispatch and missing fault tests. Hardening commits address schema/bounds/cleanup and accepted recovery; explicit-ack resolution loss, metadata retry semantics and substantive fault coverage remain. Task remains In Progress; not approved or integrated.

[01a08db4-b63a-77c1-acfd-031a000dc684] Further unmerged checkpoints through fa59ffd:14 focused tests pass, compile clean. Final adversarial /root/acceptance_provider review still blocks parent-directory symlink read, superseded-intent success ambiguity, runtime evidence validation, double dispose and pending metadata overwrite; /root/adopt_rpc fixing with regressions. Earlier service approval covered only receipt-file symlink hardening, not these broader invariants.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_rpc; independent final review /root/acceptance_provider; root verification/integration /root. Final c4ac20d reviewed and integrated with ancestry. Durable intent/accepted receipts, no automatic redispatch, explicit ack recovery, runtime evidence validation, bounded safe storage and metadata-pending admission fence verified. Root workspace build passed; authorized full daemon suite822 passed/4 skips, includes16 new receipt tests and2 fixture tests. Initial sandbox run denied loopback listeners and was rerun with required permission. Server wiring/target limits and formatter integration remain .15.3/.15.4; no deployment.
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

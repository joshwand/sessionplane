---
id: TASK-17.2.16.5.2
title: Wire shared capacity grants into managed and adopted capture
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 01:18'
updated_date: '2026-09-11 07:49'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.16.5.1
  - TASK-17.2.16.3
parent_task_id: TASK-17.2.16.5
ordinal: 172152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Integrate the resource service and owner maintenance with server, managed launch and adopted capture, preserving runtime read/control availability while unsafe new capture is refused.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Managed supervisor nonce/cap and observed source identity bind to grants before effects; mixed owners cannot overbook capacity across restart.
- [x] #2 Tests verify conservative launch failure, no-log observations, legacy reconciliation and capture within grants while the daemon is absent.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; adopt_service unmerged managed checkpoints7a51811/4f5df74/8f05501 forward reserved nonce/cap; real-ledger tests prove pre-effect create rollback and ambiguous launch charge retention (14focused pass). Adopted fixture/cap wiring underway; server resource inventory/admission still owed. Fail-closed manager changes will not merge without initialized runtime service.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root relaunched /root/resource_runtime from50d6546 to finish bounded runtime owner inventory before server wiring. Managed14/adopted11 focused tests were last worker checkpoints; root verification pending.

[01a08db4-b63a-77c1-acfd-031a000dc684] Root reran managed14/adopted11 focused tests:25passed. Runtime adapterb233d92 compiles; root review requires bounded directory scan, explicit unclassified-owner gate and durable legacy observed identity migration before approval; server still unwired.

[01a08db4-b63a-77c1-acfd-031a000dc684] Runtime wiringabc6f37 passed root workspace build and full daemon913tests/4skips in captureworktree. Follow-up159deec adds shutdown maintenance barrier and external retirement/quarantine gate; final mixed-owner server restart/admission fixture underway before review/integration.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 01:18
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Capture wiring planned after coordinator and maintenance primitives; not implemented.
---

created: 2026-09-11 06:40
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting isolated manager capture admission wiring; server wiring sequenced after manual RPC and authenticated owner maintenance.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] Integrated shared grants before managed launch and observed capture, authenticated bounded startup inventory/migration, terminal shrink and shutdown barriers. Root workspace build and full daemon 913 passed/4 skipped at a3de3bb; final 857388b runtime/server restart tests 17 passed. Independent peer review approved. Mixed real supervisor/observed restart fixture verifies stable grants and observe-only control.
<!-- SECTION:FINAL_SUMMARY:END -->

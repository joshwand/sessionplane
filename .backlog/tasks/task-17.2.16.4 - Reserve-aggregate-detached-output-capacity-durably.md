---
id: TASK-17.2.16.4
title: Reserve aggregate detached output capacity durably
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:51'
updated_date: '2026-09-11 01:04'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.10
parent_task_id: TASK-17.2.16
ordinal: 17214
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement a daemon-owned durable capacity ledger so owner grants sum to at most128MiB while each independent supervisor can keep capturing within its grant.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Atomic validated reservations never overbook and survive uncertain launch, restart and failed shrink/release.
- [ ] #2 Tests prove concurrent admission and durable fail-closed recovery; no provider or owner disk effects in allocator.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:52
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; read-only audit /root/delivery_audit, planning /root. Bounded fix for verified approved-scope resource gap; implementation not started. Plan: /private/tmp/vsagent-job-resource-gaps.md.
---

created: 2026-09-11 01:04
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting isolated durable aggregate reservation module; admission/owner integration remains separate .16.5.
---
<!-- COMMENTS:END -->

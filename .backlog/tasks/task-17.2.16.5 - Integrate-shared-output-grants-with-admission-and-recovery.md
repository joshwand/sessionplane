---
id: TASK-17.2.16.5
title: Integrate shared output grants with admission and recovery
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:51'
updated_date: '2026-09-11 01:18'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.16.3
  - TASK-17.2.16.4
parent_task_id: TASK-17.2.16
ordinal: 17215
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire managed and adopted capture to shared grants before effects, reconcile legacy owner capacity through authenticated owner maintenance, and reject capture while resource reconciliation is incomplete.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Mixed managed/adopted owners enforce total128MiB grants across daemon restart and daemon downtime.
- [ ] #2 Legacy over-cap owners are reconciled only through verified owners; uncertain effects retain charged capacity.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:52
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; read-only audit /root/delivery_audit, planning /root. Bounded fix for verified approved-scope resource gap; implementation not started. Plan: /private/tmp/vsagent-job-resource-gaps.md.
---

created: 2026-09-11 01:18
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Beginning resource coordinator .16.5.1 with injected owner ports while .16.3 maintenance completes. Runtime wiring .16.5.2 remains dependent.
---
<!-- COMMENTS:END -->

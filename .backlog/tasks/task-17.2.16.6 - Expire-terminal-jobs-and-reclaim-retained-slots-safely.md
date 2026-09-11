---
id: TASK-17.2.16.6
title: Expire terminal jobs and reclaim retained slots safely
status: To Do
assignee: []
created_date: '2026-09-11 00:51'
updated_date: '2026-09-11 00:52'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.16.5
parent_task_id: TASK-17.2.16
ordinal: 17216
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement seven-day terminal record expiry after proven owner retirement, safe quarantine and revisioned removal so expired records no longer occupy max32 slots.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Expired terminal records release capacity and slots without stopping adopted processes or removing live, unknown or unverified jobs.
- [ ] #2 Restart/fault tests cover retirement, quarantine, revision and quota release; job.removed and list snapshots stay consistent.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:52
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; read-only audit /root/delivery_audit, planning /root. Bounded fix for verified approved-scope resource gap; implementation not started. Plan: /private/tmp/vsagent-job-resource-gaps.md.
---
<!-- COMMENTS:END -->

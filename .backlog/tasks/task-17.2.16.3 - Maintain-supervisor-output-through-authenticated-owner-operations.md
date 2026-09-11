---
id: TASK-17.2.16.3
title: Maintain supervisor output through authenticated owner operations
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-11 00:51'
updated_date: '2026-09-11 01:16'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.12
parent_task_id: TASK-17.2.16
ordinal: 17213
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add authenticated owner-only maintenance, durable output cap lowering and drained terminal retirement needed for aggregate budget and seven-day expiry.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Owner maintenance serializes with append and proves durable cap, retained bytes and drained terminal state before releasing capacity.
- [ ] #2 Tests cover final-output races, failed compaction and authenticated retirement without cross-owner disk writes.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:52
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; read-only audit /root/delivery_audit, planning /root. Bounded fix for verified approved-scope resource gap; implementation not started. Plan: /private/tmp/vsagent-job-resource-gaps.md.
---

created: 2026-09-11 01:16
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting authenticated output-owner maintenance/cap/retirement primitive in isolated worktree, after tail helper integration.
---
<!-- COMMENTS:END -->

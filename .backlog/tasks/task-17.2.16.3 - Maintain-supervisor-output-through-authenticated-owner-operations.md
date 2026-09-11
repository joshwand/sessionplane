---
id: TASK-17.2.16.3
title: Maintain supervisor output through authenticated owner operations
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:51'
updated_date: '2026-09-11 06:51'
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
- [x] #1 Owner maintenance serializes with append and proves durable cap, retained bytes and drained terminal state before releasing capacity.
- [x] #2 Tests cover final-output races, failed compaction and authenticated retirement without cross-owner disk writes.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] /root/adopt_rpc resumed to8cdeeb9: per-job caps and atomic logical discard at cap0;19 focused output-store tests pass. Preliminary supervisor maintenance API is present, but proven drain/retirement/timer and dedicated supervisor tests still owed. Unmerged, no completion claimed.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; adopt_rpc checkpoint b6781c6 compiles and elevated supervisor16tests pass. Owner cap0 disk discard and authenticated maintenance implemented; final expiry/timer/failure-drain regressions in progress. Root review requires lazy-load cap restoration and output-failure drain correctness before approval/merge.
<!-- SECTION:NOTES:END -->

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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root integrated f63f2fd as2c31439 after independent adopt_service approval. Root built fixture37tests pass; integrated workspace build and daemon869passed/4skips (862+3store+4supervisor). Durable per-owner caps including crash-safe cap0, lazy recovery, single-flight trusted expiry timer and drain-failure retirement refusal verified; successful authenticated retirement reply/endpoint close/process exit proven. Runtime aggregate reservation/expiry integration remains separate.
<!-- SECTION:FINAL_SUMMARY:END -->

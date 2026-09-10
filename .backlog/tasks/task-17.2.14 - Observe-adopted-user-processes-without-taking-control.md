---
id: TASK-17.2.14
title: Observe adopted user processes without taking control
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-10 23:50'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17190
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver jobs.adopt as observe-only under doc-1 section 5.3. Own adoption/observation validation and lifecycle projection. An adopted process is not a managed child; takeover and arbitrary PID killing are outside M3.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Adoption verifies same-user/process-start identity where supported and records ownership/provenance; canStop remains false and no stdin/debugger/control attachment occurs.
- [ ] #2 Without an explicit log, only lifecycle/provenance is available. An optional log is tail-only, realpath/allowlist checked and rejects unsafe file types.
- [ ] #3 Tests cover PID reuse, unavailable identity, process exit, unsafe/unreadable log paths and rejected stop attempts without affecting user processes.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Audit current identity, registry and output integration contracts. 2. Implement an isolated observe-only adoption service with validated optional log tailing and focused safety tests. 3. Integrate jobs.adopt and lifecycle polling with RPC regressions. 4. Independently review, run root build/full suite, merge and log verified results.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] Root baseline verified across all six packages: 2276 passed/4 existing skips. Initial default-concurrency daemon run failed 12 timing/load cases; rerun of unchanged full daemon package with --maxWorkers=4 --minWorkers=1 passed778/4. Other packages passed1498 tests, including separately completing extension336 after recursive abort. Use bounded workers for final verification; do not remove tests or relax assertions.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:19
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-10 23:44
---
executor: codex; session: 01a08db4-b63a-77c1-acfd-031a000dc684; agent: /root; starting: observe-only adoption, validated optional log tailing and safety regressions.
---
<!-- COMMENTS:END -->

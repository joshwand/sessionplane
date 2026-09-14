---
id: TASK-17.2.16.6
title: Expire terminal jobs and reclaim retained slots safely
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:51'
updated_date: '2026-09-14 06:48'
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
- [x] #1 Expired terminal records release capacity and slots without stopping adopted processes or removing live, unknown or unverified jobs.
- [x] #2 Restart/fault tests cover retirement, quarantine, revision and quota release; job.removed and list snapshots stay consistent.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Review recovered coordinator and receipt checkpoint for replay and ownership safety. 2. Integrate real owner retirement, receipt cleanup, resource release and server maintenance/recovery with bounded tests. 3. Independently review, build and test before merge and final acceptance.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root relaunched /root/retirement_finish preserving uncommitted registry retirement draft. Required review fixes include final removal revision ordering, binding validation, durable journal/fault fencing and cleanup preconditions; not approved.

[01a08db4-b63a-77c1-acfd-031a000dc684] Registry-only5a7e6ff passes root36tests but remains unapproved: output-overlay binding, failed-rename revision retry and durable highwater findings need fixes. External receipt/quota/process retirement orchestration not implemented yet.

[01a08db4-b63a-77c1-acfd-031a000dc684] Registry primitive217ab10 integrated as8fce71d after independent resource_runtime approval and root41focusedcases. Root workspace build passed; full daemon882pass/1lifecyclepoll-timingfailure (isolated3lifecyclecases passed); pending fixturewait fix records1s polling versus1s assertion. Coordinatorc639038 unmerged; peerreview found phase-replay and destructive-path validation blockers, fixes underway.

[01a08db4-b63a-77c1-acfd-031a000dc684] Coordinator d81d989 adds durable external registry reservation through coordinator cleanup, restart phase replay and bounded diagnostics. Worker46registry/coordinator tests/buildpass; explicit remaining fault/forgery tests and actual receipt/owner/server ports still owed. Unmerged.

[01a08db4-b63a-77c1-acfd-031a000dc684] Coordinator40a6137 passed root51 registry/service tests and peer review of released-phase safety; root found same-process external ID reservation deletion gap, fix requested before integration. Receipt cleanup and real owner runtime wiring actively delegated in separate worktrees.

[01a09e92-d696-7f43-ab3e-645f349289ed] executor: codex; /root independently ran saved registry/coordinator/receipt candidate: 75 passed. Adversarial review /root/retirement_review found no additional class-level blocker, but confirmed absent runtime integration. Runtime wiring and prepared-phase supervisor retirement recovery remain in progress on codex/job-retirement-runtime; not complete.

[01a09e92-d696-7f43-ab3e-645f349289ed] executor: codex; /root integrated reviewed runtime and acceptance branches in 766e433, preserving ancestry. Durable supervisor retirement proof, observed capture fencing, receipt/read/managed-poll fencing, retry-safe quarantine deletion, output cache eviction and admission recovery are wired. Root independently verified 75 primitive cases, 2 actual-server expiry/restart cases, final workspace build and 2434 passing tests/4 existing skips (daemon934, +21 vs prior913). Product tree after integration exactly matches tested branch. Unknown/unverified owners remain charged and deferred; adopted processes are never signaled.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:52
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; read-only audit /root/delivery_audit, planning /root. Bounded fix for verified approved-scope resource gap; implementation not started. Plan: /private/tmp/vsagent-job-resource-gaps.md.
---

created: 2026-09-11 06:49
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root starts isolated registry-only retirement/quarantine primitives while runtime capacity integration proceeds. Owner drain/quota/receipt integration remains dependent on17.2.16.5; no expiry runtime enabled by this checkpoint.
---

created: 2026-09-14 06:22
---
executor: codex
session: 01a09e92-d696-7f43-ab3e-645f349289ed
starting: Review saved coordinator/receipt commits and finish owner runtime integration in separate worktree.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a09e92-d696-7f43-ab3e-645f349289ed] Completed in merge 766e433. Seven-day terminal expiry retires verified owners, quarantines metadata, cleans receipts/cache and releases capacity with restart-safe journals and revisioned removal. Actual server tests prove observed no-control expiry, list/event consistency and quarantine restart recovery. Independent build and full suite: 2,434 passed, four existing skips.
<!-- SECTION:FINAL_SUMMARY:END -->

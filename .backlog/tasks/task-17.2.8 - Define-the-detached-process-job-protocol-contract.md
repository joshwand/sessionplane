---
id: TASK-17.2.8
title: Define the detached process-job protocol contract
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:18'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
modified_files:
  - packages/protocol/src/types.ts
  - packages/protocol/src/rpc.ts
  - packages/protocol/src/events.ts
  - packages/protocol/test/job-protocol.types.ts
  - packages/protocol/test/job-protocol-contract.test.ts
  - packages/protocol/test/tsconfig.json
parent_task_id: TASK-17.2
type: feature
ordinal: 17130
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the process-job types, additive jobs.* requests/events/errors and capability contract approved in doc-1 sections 4, 8, 13 and 14. Recursive TaskNode/TaskRef contracts are already delivered and remain separate. This is the protocol-only checkpoint, not persistence or RPC handlers.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Contract includes job identity, verified ownership, provenance including optional TaskRef, lifecycle, output cursors, reader/sampling state and capability flags.
- [x] #2 Approved spawn/list/get/read/ack/stop/adopt/manual delivery operations and lightweight revisioned events are represented; unsupported periodic mode stays explicitly gated.
- [x] #3 Type/contract fixtures cover additive compatibility and job-specific errors; public metadata contains no environment values or secrets.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add separate detached-job domain types with verified process identity, TaskRef provenance, lifecycle, output cursors, reader/sampling state and secret-free public metadata.
2. Add all ten approved jobs RPCs, three lightweight revisioned job events, unique errors -32014 through -32022, and optional daemon capability with explicit separate periodic gate.
3. Add compiler-checked fixtures covering every operation/event and compatibility, plus focused error-contract checks.
4. Independently review, run root build/full suite against 2176 passed/4 skipped baseline, merge and finalize this protocol-only checkpoint.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0822b-d77e-7d80-9165-92e6293dc31c] executor: codex; implementation agent /root/job_protocol. Research confirms existing error range ends -32013, taskTree capability is optional, and test tsconfig includes only the prior task fixture. New job fixture must be explicitly included. No handlers/storage/process mutation in this increment; periodic sampling remains separately gated.

[01a0822b-d77e-7d80-9165-92e6293dc31c] executor: codex; implementation agent /root/job_protocol. Verified checkpoint: all ten jobs requests, three events, domain types, optional detachedJobs/periodicSampling capability and errors -32014..-32022 added. New fixture explicitly included in compiler config; checks old/manual/periodic capability shapes, rejected public env property and task/job identity separation. Two focused Vitest files/4 tests, fixture tsc and protocol build passed against worktree sources using existing main binaries; no dependency install. Independent review in progress; parent build/full suite pending.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Verified implementation checkpoint committed as 196a3dc. Parent review requested compiler-negative task/job identity and output-event payload checks plus an observed adoption fixture; these tighten coverage without changing the contract. Design section14 documents absent/false periodicSampling as unsupported and preserves TASK-17.4 approval gate.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Final verified checkpoint: implementation 196a3dc and fixture fixes 035c323 merged with ancestry as 62afa02. Independent reviewer /root/review_job_protocol found no blockers; parent reran worktree focused tests (4/4), fixture compiler and protocol build, then integrated root build and full suite. Full suite 2178 passed/4 existing skips versus baseline 2176/4: two new protocol tests, no removed tests. All ten requests/three events compiled; negative fixtures reject env fields, cross-namespace IDs and raw output invalidation payloads. Protocol declares requirements; runtime validation/redaction, job handlers and periodic enablement remain later tasks. No deployment or daemon restart.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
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

created: 2026-09-08 18:17
---
executor: codex; session: 01a0822b-d77e-7d80-9165-92e6293dc31c; agent: /root; starting: protocol-only detached-job contract in isolated worktree, following approved doc-1.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0822b-d77e-7d80-9165-92e6293dc31c] Defined the approved detached-process-job protocol: domain/provenance/process identity/output/sampling metadata, ten jobs RPCs, three revisioned events, nine stable errors and optional capabilities with separate periodic gate. Compiler fixtures preserve old-client shapes and reject public env fields and task/job identity mixups. Reviewed and merged as 62afa02; root build passed, full suite 2178 passed/4 skipped (+2). Protocol-only: no handlers/storage or deployed behavior. Next TASK-17.2.9 remains unstarted.
<!-- SECTION:FINAL_SUMMARY:END -->

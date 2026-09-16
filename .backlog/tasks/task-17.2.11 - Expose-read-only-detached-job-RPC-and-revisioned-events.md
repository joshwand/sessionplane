---
id: TASK-17.2.11
title: Expose read-only detached-job RPC and revisioned events
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.9
  - TASK-17.2.10
  - TASK-17.2.4
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17160
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the approved durable stores into read-side jobs.list/get/readOutput/ackOutput, capability detection and job revision/invalidation events. Keep the initial process-job surface feature-gated. This checkpoint enables fixture-backed observation, not process spawning or UI work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 RPC returns bounded store-backed job/output data and durable acknowledgement results with approved errors and validated provenance.
- [x] #2 Capability/version-skew behavior is explicit; unavailable jobs support is not represented as a verified empty list.
- [x] #3 Tests cover event coalescing, revisions, stale reads, acknowledgement conflicts and daemon restart recovery without leaking output/env values through diagnostic logs.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Initialize JobRegistry and JobOutputStore only when the detached-jobs feature gate is enabled; advertise the capability only after both load.
2. Add validated jobs.list/get/readOutput/ackOutput handlers that use durable stores and map approved errors.
3. Persist acknowledgement-derived output projection revisions and emit coalesced job updates.
4. Add focused daemon RPC tests for gating, bounded reads, acknowledgement conflicts, events, and restart recovery; run focused verification.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286; /root/rpc; 01a082cf-e083-7ed1-bfdf-045751685f2c] Plan: initialize registry/output only behind detachedJobs gate; expose list/get/readOutput/ackOutput with validation/error mapping; persist ack projection revisions and coalesce notifications; cover gate, durable read/ack/restart behavior.

[01a082ce-c3d2-7080-951a-3fb9ebd97286; /root/rpc; 01a082cf-e083-7ed1-bfdf-045751685f2c] Verified checkpoint: added gated registry/output initialization and capabilities; bounded list/get/readOutput/ackOutput; canonical-reader durable projection with per-reader isolation; durable revision fence, 10Hz coalesced job.updated/job.output invalidations, no raw output diagnostics; recovered jobs remain unknown. Focused daemon typecheck and 30 tests passed (job-registry, job-output-store, jobs-rpc). Root will run final workspace suite/review.

[01a082ce-c3d2-7080-951a-3fb9ebd97286; /root/rpc; 01a082cf-e083-7ed1-bfdf-045751685f2c] Review-fix checkpoint: output revisions now use validated atomic output-projection overlays rather than lifecycle job.json/audit records, so restart reconciliation remains writable; ack responses preserve recovered unknown state; no-target jobs project/invalidate output; close clears queued event timer. Added restart ack/lifecycle, no-target, and list/get projection-coherence coverage. Focused typecheck + 32 daemon tests passed.

[01a082ce-c3d2-7080-951a-3fb9ebd97286; /root/rpc; 01a082cf-e083-7ed1-bfdf-045751685f2c] Final review fixes: output overlay write now asserts safe registry root and leaf directory before atomic write; newer overlay schema makes the feature unavailable rather than yielding a verified empty list; public updatedAt never regresses behind lifecycle metadata; event test accepts lawful multi-window delivery under load. Focused typecheck + 23 registry/RPC tests passed.

[01a082ce-c3d2-7080-951a-3fb9ebd97286; /root/rpc; 01a082cf-e083-7ed1-bfdf-045751685f2c] Final gap fixes: malformed output overlay now disables job capability rather than skipping valid jobs into an empty verified list; added deterministic coalescing scheduler seam proving repeated appends share a single 100ms flush window. Focused typecheck + 25 registry/RPC tests passed.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] executor codex; agent /root. Independently reviewed and ran workspace build and full suite: 2248 passed, 4 existing skipped (+8 vs 2240 baseline). Reviewer /root/rpc_review and root identified recovery/audit, unknown-state, absent-reader events, overlay safety/version/corruption, and timing-test issues; all corrected and regression-covered before ancestry-preserving merge. No production daemon restart.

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

created: 2026-09-08 21:00
---
executor: codex
session: 01a082ce-c3d2-7080-951a-3fb9ebd97286
agent: /root/rpc
agent_session: 01a082cf-e083-7ed1-bfdf-045751685f2c
starting: Add feature-gated store-backed read-only jobs RPC, durable acknowledgement projection revisions, and bounded events.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] Completed gated store-backed jobs.list/get/readOutput/ackOutput with durable per-reader acknowledgement, bounded coalesced revisioned events, safe unavailable/version-skew behavior, and recoverable output-projection overlays. Independent build and full suite passed 2248 tests with four existing skips. Integrated commits 589b241 through 5e396ba via merge; supervisor/lifecycle follow in TASK-17.2.12/13.
<!-- SECTION:FINAL_SUMMARY:END -->

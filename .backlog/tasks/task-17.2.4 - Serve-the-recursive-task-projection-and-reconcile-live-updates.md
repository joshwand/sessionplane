---
id: TASK-17.2.4
title: Serve the recursive task projection and reconcile live updates
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:20'
updated_date: '2026-09-16 17:33'
labels: []
dependencies:
  - TASK-17.2.3
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17070
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Integrate recursive task discovery and the durable registry with daemon list/get RPCs, revisioned notifications and truthful capability reporting. Nested mutation controls remain a subsequent increment.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Task list/get return provider-backed recursive projections with bounded snapshot pagination
- [x] #2 Updates, removals and reconnect reconciliation preserve execution identity and independent descendant state
- [x] #3 Capabilities and unsupported controls are honest and existing session APIs remain compatible
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Complete provider-independent task service in TASK-17.2.4.1. 2. Wire initialized service and actual provider adapters into gated RPC/events in TASK-17.2.4.2. 3. Review and verify complete workspace without enabling stop controls or modifying legacy task APIs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Adversarial cross-layer review found omitted live observations could retain stale live/control claims after partial discovery. Applying a bounded service/registry safety correction in an isolated worktree while RPC wiring proceeds; retain lineage/state, expire observation/control only.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: task_staleness; isolated worktree /private/tmp/vsagent-m3-task-staleness; reviewing bounded stale-observation expiry correction.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: task_staleness; verified stale-claim correction committed c563a2a on codex/m3-task-staleness. Added TaskRegistry.expireUnseen(root, seen) (atomic, identity-private, no-op no persistence) and TaskService calls after successful discovery and source rejection. Expiry preserves summaries/parentage/lifetime/transcript and canOpenTranscript; historical-only omitted nodes stay stable. Verified: daemon task-service/task-registry vitest 23 tests, daemon tsc -b.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Root independently reviewed stale-claim correction and reran 23 focused registry/service tests plus daemon TypeScript build successfully. Full combined RPC suite will verify final integration.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 01:12
---
executor: codex; session: 01a078fb-e803-7760-88fb-34eaf37d5dce; starting: service coordination and flag-gated daemon RPC integration.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Read-only recursive task foundation integrated into main: durable identity/lineage, bounded provider discovery, serialized reconciliation with stale-observation expiry, paginated list/get, revisioned notifications, exact queued deletion and restart-safe feature capability. Root verified pnpm build and 2161 passing tests with 4 existing skips. Flag VSAGENT_DETACHED_JOBS=1; no UI, mutation controls, supervisor/jobs or live-provider deployment in this checkpoint.
<!-- SECTION:FINAL_SUMMARY:END -->

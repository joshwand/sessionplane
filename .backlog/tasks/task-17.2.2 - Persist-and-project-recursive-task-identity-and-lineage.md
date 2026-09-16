---
id: TASK-17.2.2
title: Persist and project recursive task identity and lineage
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 00:19'
updated_date: '2026-09-16 17:33'
labels: []
dependencies:
  - TASK-17.2.1
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17030
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Daemon task-tree registry foundation: provider-qualified execution identity, durable lineage and paginated snapshots. Provider discovery and server wiring follow in separate increments.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Duplicate sightings retain a stable identity across restart while distinct owners and retries remain separate
- [x] #2 Nested nodes, unresolved parents, invalid edges and retained ancestor stubs preserve honest independent lifecycle states
- [x] #3 Bounded snapshot pagination and revisioned updates/removals behave correctly under concurrent changes and restart
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Define provider-qualified observation identity and persisted task-tree store with serialized atomic writes. 2. Reconcile explicit parent edges and independent node state, retaining unresolved references and ancestor stubs. 3. Serve bounded immutable snapshots with opaque expiring cursors and revisioned updates/removals. 4. Test restart identity, retries, invalid graph edges, pagination/concurrency and corruption behavior; review and merge without enabling runtime RPCs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: /root/task_registry; isolated worktree /private/tmp/vsagent-m3-task-registry; implementing durable registry only.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; agent: /root/task_registry; durable task registry implemented and focused validation passed: 7 Vitest tests (restart identity/retry/owner/unknown, stubs/invalid edges/deep tree, snapshots, serialized persistence/events, corrupt/newer store) plus daemon tsc -b. No server/provider wiring.

[01a078fb-e803-7760-88fb-34eaf37d5dce] review hardening: strict Zod store schema plus semantic graph/counter validation; load-before-use lifecycle; root-bound immutable snapshot revision/coverage and cursor guard; cloned post-persist events; tombstone and omitted-parent reconciliation. Focused Vitest 8/8 and daemon tsc -b pass.

[01a078fb-e803-7760-88fb-34eaf37d5dce] final correctness pass: write-compatible observation Zod validation; one-shot successful load lifecycle blocks accidental overwrite after failed init; recovery bumps changed node revisions; safe counter exhaustion guards; graph rejects removed parents under live children; structural cycle keys. Focused Vitest 9/9 plus daemon tsc -b pass.

[01a078fb-e803-7760-88fb-34eaf37d5dce] correctness checkpoint: hardened discovery coverage map with null-prototype own-key writes/reads for opaque roots (constructor/__proto__), and capture Zod-parsed cloned observations before serialized mutation. Added focused regressions; task-registry Vitest 11/11 and daemon tsc -b pass. Branch codex/m3-task-registry in /private/tmp/vsagent-m3-task-registry; parent session to merge.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 00:26
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
starting: Isolated daemon registry foundation; no provider scanning or server wiring in this increment.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078fb-e803-7760-88fb-34eaf37d5dce] Registry foundation verified through 2646261 after independent adversarial review and root boundary checks. Stable provider/execution identity, retained parent stubs, safe restart, validated atomic writes, snapshot pagination and revisioned events implemented. Root workspace build and suite pass: 2,129 tests, 4 skipped (11 new registry tests). Provider discovery/server wiring remain separate tasks.
<!-- SECTION:FINAL_SUMMARY:END -->

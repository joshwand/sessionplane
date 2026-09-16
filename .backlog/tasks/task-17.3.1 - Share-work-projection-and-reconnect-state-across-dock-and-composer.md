---
id: TASK-17.3.1
title: Share work projection and reconnect state across dock and composer
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:21'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.2
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.3
type: feature
ordinal: 17230
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Single owner for extension/webview synchronization and reusable work-summary selectors described in doc-1 sections 2.3, 9 and 11. TASK-17.1 consumes this state; it must not fetch or aggregate an independent copy. This deliverable is client data/bridge behavior, not dock layout or composer markup.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 One typed client projection reconciles tasks/jobs snapshots, revisioned updates, removals and sequence gaps; stale/unknown/unsupported states stay distinct from empty.
- [x] #2 Selectors count each TaskRef execution once, keep jobs distinct from background agents, preserve partial discovery and avoid double-counting inclusive metrics.
- [x] #3 Reconnect freezes stale facts and disables unavailable controls until refreshed; old-daemon capability fallback is explicit.
- [x] #4 Shared tests cover snapshot/event races, duplicate appearances, completed ancestors with running descendants, and matching counts/state across dock and composer consumers.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Map the task/job protocol and existing webview bridge lifecycle.
2. Add a typed projection store that reconciles snapshots and revisioned events, detecting gaps and stale state.
3. Expose reusable selectors for dock and composer consumers with exact execution accounting.
4. Add focused shared tests for races, duplicate appearances, descendant activity, and reconnect behavior.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Added shared typed work projection, bridge snapshots/events, connection-wide seq gap recovery, reconnect stale fencing, and focused projection tests. webview test and webview tsc pass; extension tsc is blocked in this isolated worktree by missing @types/node linkage after offline install could not complete.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Hardened host synchronization after review: session-scoped terminal jobs, job scope removals, refresh generations across reconnect/gaps, independent task/job MethodNotFound and error states, bounded TaskSnapshotExpired retry, last-verified timestamp and separate task/job control readiness. Added five focused host regressions; extension and webview focused tests plus both tsc checks pass.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] executor: codex; agent: /root. Independent review required corrections to scoped unread, snapshot epochs, partial error preservation, job removal races and same-revision batch events. Isolated commits e4f9802, 02b8678, b87328f and fb27e8a implement reviewed increments; final integration review ongoing. Full build passed. Full suite hit backend timing failures; bounded-worker run passed 932/934 daemon tests and the remaining 42-test files passed individually on both unchanged main and feature worktree. No backend implementation changes or timeout relaxation.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:21
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: requested M3 reconciliation; preserves approved UX and delivery gates. To Do, no implementation started. One deliverable per isolated worktree/roughly 40-call brief; shared data ownership is explicit to avoid duplicate implementations.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-14 20:41
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root/work_projection
starting: Implement typed webview projection, reconciliation, reconnect state, and selectors; no UI or periodic sampling.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Implemented one App-owned typed task/job projection and host synchronization with scoped unread, per-entity revision/tombstone reconciliation, snapshots, removals, reconnect/gap fencing, explicit unsupported/error state, partial discovery and shared unique-execution selectors. Adversarial review fixes verified. Root full build passed; webview 840 and extension 346 tests passed (+21 total), including 11 reducer and 10 host regressions. Other workspace packages passed their unchanged suites; daemon had load-sensitive failures in broad runs, but all 934 distinct tests passed across the bounded-worker run and focused reruns, with the last two files also passing on unchanged main. Final bridge typecheck passed after dependency restoration. Dock UI and composer remain follow-on tasks; no deployment or periodic sampling.
<!-- SECTION:FINAL_SUMMARY:END -->

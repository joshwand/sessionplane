---
id: TASK-17.2.6
title: Resolve canonical nested transcript and permission targets
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:18'
updated_date: '2026-09-08 04:51'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.4
  - TASK-17.2.5
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
modified_files:
  - packages/protocol/src/types.ts
  - packages/protocol/src/rpc.ts
  - packages/daemon/src/task-registry.ts
  - packages/daemon/src/task-service.ts
  - packages/daemon/src/server.ts
  - packages/daemon/test/task-service.test.ts
  - packages/daemon/test/task-tree-rpc.test.ts
parent_task_id: TASK-17.2
type: feature
ordinal: 17110
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Complete the remaining recursive-task routing foundation from doc-1 sections 2.2 and 8. Resolve canonical TaskRef identities to bounded transcript targets and permission provenance. This deliverable owns daemon/protocol routing data, not visual breadcrumb rendering, process jobs, or messaging/resuming child agents.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A task at any known depth resolves to its provider-backed transcript target and root-to-task lineage without client-built filesystem paths or whole-transcript reads.
- [ ] #2 Permission provenance resolves to a canonical task only when evidence supports the mapping; unresolved provenance stays explicit and replies retain exact owning session/request identity.
- [ ] #3 Tests cover child-before-parent discovery, missing/retained ancestors, Claude sidecars versus Codex threads, and stale or cross-root references; no inferred child resume/control authority is introduced.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend the recursive-task registry/service with a provider-backed, bounded transcript-target resolver that returns canonical root-to-task lineage and rejects stale/cross-root/unopenable references.
2. Add an evidence-only permission provenance resolver that preserves the owning session/request route and never invents child control or resume authority.
3. Wire no UI or stop behavior; cover Claude sidecars, Codex child threads, missing/retained parents, child-before-parent, and stale/cross-root cases with focused daemon tests.
4. Run focused tests and daemon type/build checks; record verified findings.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07f4b-7b1c-7e13-aa66-51c41a4fe5a3; parent=01a07812-63a6-7af0-9697-6335a841bf8c; agent=/root/routing] Research: TASK-17.2.1–.5 already provide TaskRegistry/TaskService, bounded Claude and Codex discovery, TaskNode transcript IDs, and exact pending permission storage keyed by session/request. Implementing only canonical target/lineage and evidence-gated enrichment; Stop/UI/resume remain excluded.

[01a07f4b-7b1c-7e13-aa66-51c41a4fe5a3; parent=01a07812-63a6-7af0-9697-6335a841bf8c; agent=/root/routing] Implemented additive tasks.resolveTranscript with opaque bounded lineage pages, strict canonical Claude/Codex targets and provider revalidation; added arrival-only cached permission task provenance that preserves exact session/request routing and strips untrusted task fields. Verified daemon typecheck; task-service 14/14; task-tree RPC 5/5 (loopback permission). No Stop/UI/resume/job changes.

[01a07f4b-7b1c-7e13-aa66-51c41a4fe5a3; parent=01a07812-63a6-7af0-9697-6335a841bf8c; agent=/root/routing] Added AC-focused regressions: child-before-parent and retained ancestor lineage paging, expired/cross-target cursors, mismatched/stale provider target rejection, plus verified/unresolved permission notices preserving session/request replies and excluding resolved-request replay. Reverified daemon typecheck; task-service 15/15; task-tree RPC 5/5.

[01a07f4b-7b1c-7e13-aa66-51c41a4fe5a3; parent=01a07812-63a6-7af0-9697-6335a841bf8c; agent=/root/routing] Review note: lineage page snapshots are immutable for pagination, while every tasks.resolveTranscript call intentionally revalidates its current provider target; a later page may therefore reject a stale target rather than serve an old route.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:18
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

created: 2026-09-08 04:33
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
starting: canonical nested transcript and permission routing; isolated implementation, independent review and root verification. Stop controls and UI remain out of scope.
---
<!-- COMMENTS:END -->

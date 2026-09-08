---
id: TASK-17.2.10
title: Store bounded job output and durable agent unread cursors
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 19:03'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.8
  - TASK-17.2.9
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17150
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver job output storage, bounded cursor reads, retention and per-agent watermarks from doc-1 sections 4.2 and 6. Own the output/reader store only; no process spawn, delivery scheduler or UI acknowledgement behavior is implemented here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Output reads enforce byte/line limits, generation-aware cursors, UTF-8 boundaries and explicit truncation; control/binary output is safely represented.
- [ ] #2 Agent watermarks persist per target session and use compare-and-set; reading output for the UI never acknowledges it.
- [ ] #3 Retention obeys per-job/global ceilings and reports removed unread ranges; tests cover cursor conflicts, restart, invalid cursors and partial writes.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement a standalone daemon output/reader store using the approved protocol and vsagent-owned per-job paths, with bounded append chunks, generation-aware reads and atomic durable state.
2. Implement serialized per-session compare-and-set watermarks and retention with explicit removed-range reporting; UI reads remain side-effect free.
3. Cover byte/line limits, UTF-8/control bytes, invalid cursors, retention gaps, concurrent acknowledgements and restart/partial writes with focused tests.
4. Independently review, run parent build and full suite, merge preserving ancestry, and finalize this storage-only task.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[; agent=/root/output_store] Design checkpoint: standalone JobOutputStore owns validated job output/index/readers paths; opaque generation+monotonic logical-offset cursors; serialized durable append/CAS/retention. No registry/RPC/UI integration.

[; agent=/root/output_store] Blocked checkpoint: discarded untested initial output-store draft after review found unbounded reads, hard-coded generation, invalid head/tail gap handling, incomplete transaction recovery, and byte/render limit violations. No code commit. Detailed untracked handoff: /private/tmp/TASK-17.2.10-output-store-handoff.md. A successor needs a new transaction/index design before implementation.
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

created: 2026-09-08 18:57
---
executor: codex; session: 01a08261-4f14-71c0-930b-894d560302e6; agent: /root; starting: isolated output/reader store implementation and recovery verification.
---
<!-- COMMENTS:END -->

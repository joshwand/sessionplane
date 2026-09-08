---
id: TASK-17
title: 'M3 Detached agents, subagents, and jobs'
status: In Progress
assignee:
  - '@codex'
created_date: '2026-08-24 06:05'
updated_date: '2026-09-08 00:17'
labels:
  - m3
  - detached
  - lifecycle
dependencies: []
references:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
type: feature
ordinal: 17000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design and deliver daemon-owned detached work that survives turns, with a usable status and control surface. The daemon must distinguish delegated turn-scoped work from detached persistent work; Alex must set sequencing and review the RPC design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Alex approves sequencing and the RPC design
- [ ] #2 Detached work survives the initiating turn as specified
- [ ] #3 The daemon distinguishes delegated turn-scoped work from detached persistent work
- [ ] #4 Users can inspect provenance, state, output, and lifecycle controls
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Obtain Alex’s approval for sequencing and the additive detached-job RPC contract.
2. Complete TASK-17.2: define protocol records/events, implement a durable daemon job registry and output store, add spawn/list/read/ack/stop/adopt/sampling/feed handlers, and cover lifecycle/restart/safety behavior with tests.
3. Complete TASK-17.3: add the collapsed/expanded detached-work dock with status, unread count, live tail, sampling, provenance, feed, stop, and terminal actions plus failure-state tests.
4. Complete TASK-17.1: derive the composer eyebrow from the same live work projection so delegated tasks, shells, background tasks, and detached work remain distinguishable and stale/disconnected state is explicit.
5. Run package and monorepo verification, then finalize each subtask and the parent against objective acceptance-criteria evidence.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; cwd: /Users/dev/work/vsagent. Extended doc-1 for recursively nested subagent tasks: stable identity and parentage, provider-owned lifetime, descendant rollups, nested transcript/permission/stop routing, background dock links, job provenance, additive task RPC/capabilities, compatibility, tests, rollout, and review decisions. Reviewed against current TaskSummary and session task APIs; document diff passes whitespace checks. Design-only update; no product code changed or implementation approval inferred.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-06 23:13
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
cwd: /Users/dev/work/vsagent
starting: Design-only extension of doc-1 for subagent tasks and nested delegation; existing implementation status and plan remain pending review.
---

author: @codex
created: 2026-09-08 00:17
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
cwd: /Users/dev/work/vsagent
Alex approved the revised doc-1 design, including nested subagent tasks, on 2026-09-07: "design is approved, whats next". Sequencing and RPC approval criterion is satisfied. Next implementation increment is the recursive task foundation; this turn records approval and explains next steps.
---
<!-- COMMENTS:END -->

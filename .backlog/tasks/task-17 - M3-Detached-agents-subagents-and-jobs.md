---
id: TASK-17
title: 'M3 Detached agents, subagents, and jobs'
status: In Progress
assignee:
  - '@codex'
created_date: '2026-08-24 06:05'
updated_date: '2026-09-08 03:24'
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
Deliver the approved M3 design for provider-owned recursive tasks and daemon-managed detached process jobs. TASK-17.2 owns the manual-first backend substrate; TASK-17.3 owns the shared client projection and detailed background dock; TASK-17.1 owns the compact composer summary consuming that projection. TASK-17.4 separately tracks periodic sampling behind its explicit visible-delivery approval gate. Provider tasks and managed jobs retain distinct lifetime, provenance and control semantics.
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
1. Design/sequencing approval and recursive foundation TASK-17.2.1–17.2.5 are complete.
2. Finish remaining substrate TASK-17.2.6–17.2.16, including evidence-gated nested controls and manual-first managed jobs.
3. Finish TASK-17.3.1–17.3.4: shared client projection, detailed background dock, target-specific actions and safe terminal handoff.
4. Finish TASK-17.1: compact composer summary and navigation reusing the shared projection; no duplicated detailed surface or state ownership.
5. Obtain explicit visible-delivery acceptance before enabling periodic sampling in TASK-17.4.
6. Verify each increment and finalize parents only against acceptance evidence; preserve manual-first versus gated-periodic status.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; cwd: /Users/dev/work/vsagent. Extended doc-1 for recursively nested subagent tasks: stable identity and parentage, provider-owned lifetime, descendant rollups, nested transcript/permission/stop routing, background dock links, job provenance, additive task RPC/capabilities, compatibility, tests, rollout, and review decisions. Reviewed against current TaskSummary and session task APIs; document diff passes whitespace checks. Design-only update; no product code changed or implementation approval inferred.

[01a07812-63a6-7af0-9697-6335a841bf8c] Reconciled TASK-17.1/TASK-17.3 ownership and dependencies; added explicit remaining substrate/dock children and separate approval-gated TASK-17.4. Bookkeeping only; no additional implementation completed.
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

created: 2026-09-08 03:24
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
Backlog decomposition and scope reconciliation only; no implementation or completion claimed.
---
<!-- COMMENTS:END -->

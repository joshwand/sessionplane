---
id: TASK-17
title: 'M3 Detached agents, subagents, and jobs'
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:05'
updated_date: '2026-11-21 09:43'
labels:
  - m3
  - detached
  - lifecycle
dependencies: []
references:
  - _memory/knowledgeBase/designs/m3-detached-work.md
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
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
- [x] #2 Detached work survives the initiating turn as specified
- [x] #3 The daemon distinguishes delegated turn-scoped work from detached persistent work
- [x] #4 Users can inspect provenance, state, output, and lifecycle controls
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Approved design and TASK-17.2 substrate are complete.
2. TASK-17.3.1 shared projection, .2 dock inspection and .3 targeted controls are complete and merged.
3. TASK-17.1 compact composer summary is complete and merged.
4. Resolve TASK-17.3.4 terminal design mismatch (API-backed read-only terminal versus defer file-based access), then implement/verify its chosen scope.
5. Obtain explicit visible-delivery and queue-semantics acceptance before enabling periodic TASK-17.4.
6. Finalize dock and epic only once outstanding terminal/periodic scope is resolved.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex; cwd: /Users/dev/work/vsagent. Extended doc-1 for recursively nested subagent tasks: stable identity and parentage, provider-owned lifetime, descendant rollups, nested transcript/permission/stop routing, background dock links, job provenance, additive task RPC/capabilities, compatibility, tests, rollout, and review decisions. Reviewed against current TaskSummary and session task APIs; document diff passes whitespace checks. Design-only update; no product code changed or implementation approval inferred.

[01a07812-63a6-7af0-9697-6335a841bf8c] Reconciled TASK-17.1/TASK-17.3 ownership and dependencies; added explicit remaining substrate/dock children and separate approval-gated TASK-17.4. Bookkeeping only; no additional implementation completed.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Continued Task17 through shared client projection, background inspection, guarded per-item Feed/Sample/off-manual/Stop and compact composer summary. Root independently reviewed, built and tested every increment; final suites: protocol49, session-view73, transcript213, daemon934, webview853, extension361 =2483 passed,4 existing skips. Earlier backend parallel timeouts resolved under single-worker full suite without timeout changes. Completed .3.1/.2/.3 and .1; preserved ancestry and removed finished worktrees. Parent remains In Progress for .3.4 terminal preference/acceptance and separately gated .4 periodic sampling. User changes preserved; no production deployment/restart.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] User requested a separate completion/exit delivery task and spec. Created TASK-17.5 (To Do), canonical _memory/knowledgeBase/designs/detached-job-completion-delivery.md. Independent of terminal access and periodic sampling; proposed configuration and automatic-turn behavior are not implemented or approved by task creation. No changes to existing terminal or periodic approval gates.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: all 4 parent ACs met; closed by owner decision. Open scope continues in its own tasks: TASK-17.3 (dock, remaining 17.3.4 terminal handoff) and TASK-17.4 (periodic sampling, behind the visible-delivery approval gate).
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
M3 detached work delivered: approved design (m3-detached-work.md), detached-job substrate (17.2), compact composer summary (17.1), completion delivery (17.5), and the shared projection and guarded controls of the dock (17.3.1-17.3.3). Final suites at completion: protocol 49, session-view 73, transcript 213, daemon 934, webview 853, extension 361 passed. Remaining dock terminal handoff (17.3.4) and approval-gated periodic sampling (17.4) are tracked in their own tasks.
<!-- SECTION:FINAL_SUMMARY:END -->

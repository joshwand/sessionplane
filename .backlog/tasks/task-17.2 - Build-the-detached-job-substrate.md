---
id: TASK-17.2
title: Build the detached-job substrate
status: In Progress
assignee:
  - '@codex'
created_date: '2026-08-24 06:06'
updated_date: '2026-08-27 20:03'
labels:
  - m3
  - detached
  - daemon
dependencies: []
references:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17
type: feature
ordinal: 29000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Create daemon-owned shells and watchers that survive turns, with spawn/list/stop, buffered output and unread watermark, agent sampling, and user-process adoption. Requires an RPC design review with Alex.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex approves the RPC design before incompatible surface changes
- [ ] #2 Jobs can be spawned, listed, and stopped
- [ ] #3 Output is buffered with a durable unread watermark
- [ ] #4 Agent sampling and user-process adoption have explicit ownership and safety behavior
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Review and approve the additive RPC design with Alex.
2. Add detached-job protocol types, request methods, and notifications.
3. Implement durable job metadata/output, process lifecycle, adoption safety, and sampling/feed behavior in the daemon.
4. Add focused protocol and daemon tests, including initiating-turn completion and daemon restart recovery.
5. Verify and finalize TASK-17.2 before starting TASK-17.3.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.
<!-- SECTION:NOTES:END -->

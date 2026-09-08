---
id: TASK-17.2.12
title: Supervise managed jobs independently of daemon lifetime
status: To Do
assignee: []
created_date: '2026-09-08 03:19'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.9
  - TASK-17.2.10
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17170
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the approved per-job supervisor and verified managed-process lifecycle in doc-1 section 5. Own process/control/output plumbing only; daemon RPC integration and retirement handling follow separately. Use isolated fixtures, not user processes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A managed child has explicit argv/cwd/environment handling and verified process identity; stdout/stderr reach the durable writer while the initiating turn or daemon exits.
- [ ] #2 The daemon can authenticate/reconnect to its own surviving supervisor and observe normal exit or failure; arbitrary processes cannot impersonate a supervisor.
- [ ] #3 Graceful stop and escalation reverify identity, remain idempotent, and never signal a reused PID; focused real subprocess tests prove output and control survive loss of the daemon-side connection.
<!-- AC:END -->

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
<!-- COMMENTS:END -->

---
id: TASK-17.2.7
title: Verify nested stop capabilities and exact execution routing
status: To Do
assignee: []
created_date: '2026-09-08 03:18'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.4
  - TASK-17.2.5
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17120
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Complete the capability-boundary checkpoint in doc-1 sections 2.2, 8 and 16. Current Claude evidence does not guarantee stop scope/durable execution identity; Codex has no stopTask. This task must produce a verified per-provider result, not promise unsupported Stop. UI presentation belongs to TASK-17.3.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 For each provider, record evidence for owning runner, exact execution identity and task-versus-subtree cancellation scope, or an explicit unsupported result.
- [ ] #2 Enable tasks.stop only for verified current execution/scope; otherwise return the documented not-controllable/identity error and keep capability disabled. Unsupported providers can satisfy this criterion through explicit evidence and safe fallback.
- [ ] #3 Tests prove stale executions and wrong owners cannot be stopped, parent completion/stop does not fabricate descendant termination, and detached jobs are outside task cancellation scope.
<!-- AC:END -->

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
<!-- COMMENTS:END -->

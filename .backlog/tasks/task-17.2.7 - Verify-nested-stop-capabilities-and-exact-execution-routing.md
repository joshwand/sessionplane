---
id: TASK-17.2.7
title: Verify nested stop capabilities and exact execution routing
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:18'
updated_date: '2026-09-08 18:06'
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

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Audit installed Claude SDK/CLI and vendored/current Codex cancellation contracts for owner, execution identity, and descendant scope.
2. Retain disabled recursive Stop where evidence is insufficient; add focused RPC regressions for stale identities, wrong roots/owners, independent descendant state and detached-job exclusion.
3. Independently review the evidence and diff, run root build/full suite against current baseline, merge with ancestry preserved, and record the provider result.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0822b-d77e-7d80-9165-92e6293dc31c] executor: codex; agent: /root/stop_audit via parent. Research: Claude sidecar discovery has executionId=null and no verified cancellation scope; Codex runner uses turn/interrupt and has no stopTask. Both adapters publish canStop=false/stopScope=unknown. tasks.stop rejects mismatched identity then fails closed without runner routing. Adding objective regression coverage; no provider-control enablement.

[01a0822b-d77e-7d80-9165-92e6293dc31c] executor: codex; implementation agent /root/stop_audit. Verified checkpoint 59f544b: task-tree RPC and registry tests pass 18/18; added stopped-parent regression and strengthened existing RPC assertions for mismatch, cross-root, disabled capabilities, no broad cancellation, and job namespace rejection. Provider evidence recorded in doc-1. Baseline current HEAD is 2175 passed/4 skipped, not prior handoff count 2169. Worktree full-build attempt lacked root dependencies (tsc not found); final build uses main checkout with existing dependencies, no install required. Independent review and integration verification pending.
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

created: 2026-09-08 17:59
---
executor: codex; session: 01a0822b-d77e-7d80-9165-92e6293dc31c; agent: /root; cwd: /Users/dev/work/vsagent; starting: audit current provider nested-stop evidence and verify safe unsupported routing in an isolated worktree.
---
<!-- COMMENTS:END -->

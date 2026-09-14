---
id: TASK-17.3.3
title: Wire target-specific dock controls and failure feedback
status: In Progress
assignee: []
created_date: '2026-09-08 03:21'
updated_date: '2026-09-14 23:11'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.3.2
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.3
type: feature
ordinal: 17250
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Own dock command/bridge integration for Feed, manual sampling settings, managed Stop and verified task Stop using the approved public APIs. Shared synchronization belongs to TASK-17.3.1 and process lifecycle belongs to TASK-17.2. Terminal log handoff is a following distinct task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Every action carries the exact job/task/target-session identity and honors capability, execution-scope, observed ownership and stale-state limits.
- [ ] #2 Feed/manual sample advances displayed unread only after accepted delivery; rejected/busy/disconnected targets keep output unread and show actionable feedback. Periodic mode remains unavailable before TASK-17.4.
- [ ] #3 Any aggregate stop is explicit confirmed per-item fan-out with partial results; task stops do not include detached jobs and unknown stop scope stays disabled.
- [ ] #4 Behavioral tests cover stale clicks, concurrency, unavailable controls and failed actions without blocking the composer or inventing terminal states.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] Implemented target-specific dock action bridge: host revalidates scope, projection generation/readiness and clicked process/execution identities; failures are row-local and action-correlated; accepted delivery refreshes shared projection without optimistic unread acknowledgement. Focused webview (5) and extension host (6) tests plus protocol/webview/extension TypeScript build pass.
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

created: 2026-09-14 23:05
---
executor: 
session: 
agent: /root/dock_controls
starting: Wire exact-target dock Feed, manual sampling, and managed/provider stop controls with host revalidation and failure feedback in isolated worktree.
---
<!-- COMMENTS:END -->

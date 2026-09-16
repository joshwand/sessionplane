---
id: TASK-17.3.3
title: Wire target-specific dock controls and failure feedback
status: Done
assignee: []
created_date: '2026-09-08 03:21'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.3.2
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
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
- [x] #1 Every action carries the exact job/task/target-session identity and honors capability, execution-scope, observed ownership and stale-state limits.
- [x] #2 Feed/manual sample advances displayed unread only after accepted delivery; rejected/busy/disconnected targets keep output unread and show actionable feedback. Periodic mode remains unavailable before TASK-17.4.
- [x] #3 Any aggregate stop is explicit confirmed per-item fan-out with partial results; task stops do not include detached jobs and unknown stop scope stays disabled.
- [x] #4 Behavioral tests cover stale clicks, concurrency, unavailable controls and failed actions without blocking the composer or inventing terminal states.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] Implemented target-specific dock action bridge: host revalidates scope, projection generation/readiness and clicked process/execution identities; failures are row-local and action-correlated; accepted delivery refreshes shared projection without optimistic unread acknowledgement. Focused webview (5) and extension host (6) tests plus protocol/webview/extension TypeScript build pass.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Root independently reviewed guarded per-item controls, duplicate/correlated UI and host handling, per-resource snapshot readiness invalidation, exact proc/task identity checks, stale revalidation, nested failure feedback and explicit cursor-conflict refresh/retry. Full build and affected suites passed: webview847, extension361 (+13 vs inspection checkpoint). No aggregate stop introduced; no periodic enablement, backend changes, production mutation or deployment. Agents dock_controls and control_host_fix logged implementation through commits.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Added Feed to this session, manual Sample, off/manual sampling settings, verified managed Stop and exact-scope provider task Stop, with per-row pending/failures. Unsupported/stale/observed controls remain unavailable. Shared projection updates unread only after accepted delivery; no optimistic ack or composer busy changes. Root build and847 webview/361 extension tests passed;25 focused host regressions and7 dock DOM tests cover review cases.
<!-- SECTION:FINAL_SUMMARY:END -->

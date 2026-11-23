---
id: TASK-17.1
title: B27 Show a live composer eyebrow for active work
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:06'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - composer
dependencies:
  - TASK-17.3.1
  - TASK-17.3.2
  - TASK-17.3.3
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17
type: enhancement
ordinal: 17270
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Render a compact live summary above the composer using the shared projection and selectors owned by TASK-17.3.1. Distinguish blocking work, delegated/provider tasks and detached jobs without creating another detailed task list. Activating the background-work summary expands/focuses the dock built by TASK-17.3.

This task owns composer presentation, prioritization, accessibility and navigation only. It does not own a second RPC subscription/cache/reducer, output tail, sampling or lifecycle controls. Detached jobs and background agents must not independently make the composer busy or change Send into Queue. Detailed inspection and actions belong exclusively to TASK-17.3.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The composer summary updates from TASK-17.3.1 shared selectors without independent polling or duplicated work-state reduction; counts agree with the dock for the same scope.
- [x] #2 Blocking work, delegated tasks and detached jobs remain distinguishable in a compact prioritized summary; duplicate references and descendant rollups are not presented as additional tasks.
- [x] #3 Partial, unknown, stale and disconnected information is represented explicitly rather than as zero active work or verified completion.
- [x] #4 Keyboard and pointer activation of the background-work summary expands and focuses the corresponding dock surface without recreating its inspection or controls.
- [x] #5 Background agents and detached jobs do not independently alter composer busy/send/queue semantics.
- [x] #6 Focused tests cover live transitions, cross-surface consistency, stale/partial state, accessible dock navigation and unchanged composer submission behavior.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend the shared work-summary selector with presentation-only verified scope and detached unread facts.
2. Render a compact composer summary immediately above Composer and route its background chips through the dock’s existing expandAndFocus handle.
3. Verify focused selector, dock, composer-summary and App submission regressions.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] /root/composer_summary: Added a shared-selector-only composer summary with verified direct/descendant scope facts, explicit partial/unknown/stale rendering, detached unread/attention tooltip, and existing dock focus navigation. Focused webview checks pass: composer-work-summary (4), work-projection (11), background-work-dock (7); direct webview tsc passes.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] /root/composer_summary: Verified checkpoint committed as 2f62c65 (feat(webview): summarize active composer work). No Send/Queue reducer, polling, output reads, or lifecycle mutations were added; handoff to root for review/integration.

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Root reviewed summary and fixed foreground-only dead navigation and hidden stale-empty state. Root final full build passed; webview 853 tests passed, including 6 summary/component/App regressions. Other final suites: extension361, daemon934 with4 existing skips, protocol49, session-view73, transcript213. Total2483 passed,4 skips. App integration verifies background activation expands/focuses the existing dock and an idle composer still sends directly while background work runs. No independent projection or polling added.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 03:24
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
Backlog decomposition and scope reconciliation only; no implementation or completion claimed.
Scope boundary: compact summary and dock navigation only; depends on TASK-17.3 and reuses its shared projection.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-14 23:59
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root
Sequencing clarification: the shared projection, dock inspection/focus interface and controls are now complete. Composer presentation depends on those three delivered children, not the independent terminal handoff awaiting a design preference. This changes dependency precision only; scope remains compact summary/navigation and unchanged Send/Queue behavior.
---

author: @codex
created: 2026-09-15 00:06
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root/composer_summary
starting: Implement compact shared-projection composer summary and dock navigation in isolated codex/task-17-1 worktree.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Added compact prioritized blocking/agent/detached composer summary from shared selectors. Counts use verified ancestry and unique task identities; partial, unavailable and stale-empty states remain explicit. Background chips focus the existing dock; foreground-only summaries are informational. No Send/Queue behavior change. Root build and full affected suite passed (853 webview tests), with App-level focus/send coverage. Terminal17.3.4 and gated periodic17.4 remain separate.
<!-- SECTION:FINAL_SUMMARY:END -->

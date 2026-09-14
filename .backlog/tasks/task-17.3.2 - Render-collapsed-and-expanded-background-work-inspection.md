---
id: TASK-17.3.2
title: Render collapsed and expanded background-work inspection
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 03:21'
updated_date: '2026-09-14 22:54'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.3.1
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.3
type: feature
ordinal: 17240
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Own dock presentation under doc-1 section 10 using the shared client projection. Include managed/observed process jobs and explicit background-agent links; render detailed inspection here, not again above the composer. No independent RPC cache, count logic or process lifetime inference.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Collapsed dock summarizes only its background contents, with separate agent/job counts, attention and unread-by-agent information; it does not duplicate blocking/foreground task lists.
- [ ] #2 Expanded typed rows show job output/sampling/provenance and background-agent own state, descendant activity and canonical breadcrumbs without treating agents as process jobs.
- [ ] #3 Background agents link to existing transcript/navigation targets at arbitrary depth; unknown lifetime remains explicit rather than guessed as durable detachment.
- [ ] #4 Keyboard, focus, theme/high-contrast and stale/unknown states are exercised in DOM/browser tests; opening or tailing the dock never acknowledges agent unread.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect TASK-17.3.1 projection, App layout, bridge APIs, and visual tokens.
2. Render accessible collapsed/expanded dock from shared selectors with detail navigation and read-only output inspection.
3. Add focused DOM tests for counts, stale/unknown state, unread preservation, and focus restoration; compile and report checkpoint.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Checkpoint: dock consumes selectBackgroundWork, renders explicit background agents plus root jobs, and adds read-only task-route/output bridge handlers. Focused webview tests (14) and webview/extension TypeScript checks pass. Visual fixture added; pending parent review/browser render and integration.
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

created: 2026-09-14 22:47
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root/dock_inspection
starting: implement background-work dock from shared App projection in isolated worktree
---
<!-- COMMENTS:END -->

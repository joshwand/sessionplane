---
id: TASK-17.3.2
title: Render collapsed and expanded background-work inspection
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:21'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.3.1
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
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
- [x] #1 Collapsed dock summarizes only its background contents, with separate agent/job counts, attention and unread-by-agent information; it does not duplicate blocking/foreground task lists.
- [x] #2 Expanded typed rows show job output/sampling/provenance and background-agent own state, descendant activity and canonical breadcrumbs without treating agents as process jobs.
- [x] #3 Background agents link to existing transcript/navigation targets at arbitrary depth; unknown lifetime remains explicit rather than guessed as durable detachment.
- [x] #4 Keyboard, focus, theme/high-contrast and stale/unknown states are exercised in DOM/browser tests; opening or tailing the dock never acknowledges agent unread.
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

[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Root reviewed and integrated inspection, output retry/focus/availability fixes, and host regressions. Independent full build passed; webview 845 and extension 350 tests passed (+9 over prior checkpoint). Browser fixture checked in headless Chrome: keyboard activation, expanded light/forced-color rendering, readable accessible names, no horizontal overflow at 360px. Screenshots /private/tmp/task-17-dock-*-expanded.png. UI reads use current bounded tail without ack; closed disclosures stop fetching and failed reads do not loop. No production restart/deploy.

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

created: 2026-09-14 22:47
---
executor: codex
session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899
agent: /root/dock_inspection
starting: implement background-work dock from shared App projection in isolated worktree
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] Added the accessible collapsed/expanded background-work dock using shared selectors. Separate background-agent and process-job inspection, nested canonical transcript navigation, provenance/process/sample details, root-scoped bounded live output, stale/error/unsupported display and stable focus behavior. Verified by root build, 845 webview and 350 extension tests, and fixture Chrome checks. Lifecycle/feed/sampling controls remain TASK-17.3.3; terminal handoff remains .4.
<!-- SECTION:FINAL_SUMMARY:END -->

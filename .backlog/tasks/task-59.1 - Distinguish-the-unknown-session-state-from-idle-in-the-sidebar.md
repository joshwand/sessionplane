---
id: TASK-59.1
title: Distinguish the unknown session state from idle in the sidebar
status: Done
assignee:
  - '@claude'
created_date: '2026-09-05 04:40'
updated_date: '2026-11-21 22:53'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 70000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sessionRowState maps both idle and a status the daemon could not read to a mark that renders identically (a hollow grey ring, sidebar.css lines 429-434), and ROW_STATE_WORDS gives unknown the empty string (model.ts around line 171) so neither the meta line nor the tooltip says anything about it. A cold session therefore shows a ring with no word anywhere. Give unknown its own mark and its own word.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The unknown row state renders with a mark visibly distinct from idle
- [x] #2 The unknown row state contributes a status word to the meta line, accessible name, and tooltip
- [x] #3 Marks stay distinguishable by shape, not colour alone, on Dark Modern and Light Modern
- [x] #4 Unit tests in packages/webview cover the unknown state word and mark
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Add a dashed-ring .sidebar-dot[data-state='unknown'] rule in sidebar.css (was sharing idle's solid-ring rule), backed by a new --va-dot-unknown-border token in tokens.css. Give ROW_STATE_WORDS.unknown the word 'status unknown' in model.ts (was ''), which flows into the meta line, accessible name and tooltip via sessionStatusWord/sessionRowAccessibleName/sessionRowTooltip with no other code changes needed. Update the two existing tests that asserted the empty string, and add a render-level test asserting the unknown dot's data-state differs from idle and carries the new word.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[786630eb-ad36-44e8-8b27-43b47376cfad] Verified: pnpm --filter @vsagent/webview exec vitest run test/sidebar-model.test.ts test/sidebar-view.test.tsx -> 245 passed. Full pnpm --filter @vsagent/webview test -> 822 passed (40 files). Workspace pnpm -r build clean; pnpm -r test -> daemon 600 passed/4 skipped, webview 822 passed, extension 310 passed. AC3 (Dark Modern / Light Modern) not visually screenshotted; the distinguishing change is border-style: dashed vs solid, which is theme-independent (both themes reuse the same --va-dot-idle-border/--va-dot-unknown-border color-mix expression), so the shape difference should hold under either theme, but this was reasoned from source, not confirmed with a rendered screenshot. Leaving AC3 unchecked pending a visual check.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: owner confirmed in the sidebar that idle, unknown and done are distinguishable; AC3 ticked. Closed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 04:45
---
session: 786630eb-ad36-44e8-8b27-43b47376cfad
starting: implementing the unknown row state (distinct mark + status word)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Unknown session state renders a dashed ring distinct from idle, with a status word in the meta line, accessible name and tooltip; unit tests cover the word and mark. Merged to main; shape-distinguishability visually confirmed by the owner.
<!-- SECTION:FINAL_SUMMARY:END -->

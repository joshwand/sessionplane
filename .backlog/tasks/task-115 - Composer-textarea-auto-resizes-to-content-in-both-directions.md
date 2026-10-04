---
id: TASK-115
title: Composer textarea auto-resizes to content in both directions
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-04 04:43'
updated_date: '2026-10-04 04:52'
labels: []
dependencies: []
ordinal: 224152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer textarea sizes itself with rows = min(6, newline count), so soft-wrapped lines do not grow it, and once the user drags the TASK-30 resize handle the height is pinned and no longer tracks content. The textarea should grow and shrink with its content, including wrapped lines, while the dragged height acts as a minimum. Decided with the user: dragged height is the floor; auto-grow ceiling is the existing 50 percent of window height (COMPOSER_MAX_HEIGHT_FRACTION).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Height follows content measured by scrollHeight, so soft-wrapped lines grow the textarea, not only newlines
- [ ] #2 Deleting content shrinks the textarea back down, never below the floor
- [ ] #3 With no dragged height the floor is one line; with a dragged height the floor is that height
- [ ] #4 Height never exceeds 50 percent of window height; beyond that the textarea scrolls
- [ ] #5 Height is recomputed when text changes (typing, paste, history recall, send/clear), when the composer width changes, and on window resize
- [ ] #6 Drag handle, localStorage persistence and double-click reset from TASK-30 keep working, with double-click returning the floor to one line
- [ ] #7 Unit tests in packages/webview/test cover grow, shrink, floor, ceiling and the drag interaction; pnpm -r test passes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Composer.tsx: replace rows=min(6,lines) with a layout effect that sets height to auto, reads scrollHeight, and applies clamp(scrollHeight, floor, 50% window), floor = userHeight ?? one-line height. Re-run on text change, ResizeObserver width change, window resize.
2. Drag handle sets the floor (userHeight) as today; double-click clears it.
3. CSS: overflow-y auto on the textarea so content past the ceiling scrolls.
4. Tests in packages/webview/test (jsdom has no layout, so stub scrollHeight).
5. Sonnet implements in worktree; Sonnet review; merge; full suite.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
sonnet implementer, parent session 9db3762c-31f9-4ac3-9a31-618714274266. Branch worktree-agent-a204808aacc569f63 commit aafdeab: layout effect in Composer.tsx sets height = clamp(scrollHeight, userHeight or 0, 50 percent of window), overflow-y auto past ceiling; re-measures on text, userHeight, window resize, ResizeObserver width change. New test composer-autosize.test.tsx (6); composer-resize (8) still pass; webview suite 936 pass, tsc clean. Unverified: real-browser layout. No design doc mentions composerHeight/auto-grow/rows.

sonnet implementer, parent session 9db3762c-31f9-4ac3-9a31-618714274266. Review fixes: content height now measured on a hidden clone textarea (live textarea never collapsed, so scrollTop and dock/transcript height are untouched); overflowY decided from rendered scrollHeight vs clientHeight; ResizeObserver on the textarea bumps a tick only when its rendered width/height differs from what the layout effect last recorded, so own writes cannot loop. Tests 939 pass, tsc clean. Unverified: real-browser layout, including scrollbar-induced rewrap edge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 04:43
---
executor: claude
session: 9db3762c-31f9-4ac3-9a31-618714274266
starting: delegate implementation to a Sonnet agent in a worktree
---
<!-- COMMENTS:END -->

---
id: TASK-115
title: Composer textarea auto-resizes to content in both directions
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 04:43'
updated_date: '2026-11-21 02:22'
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
- [x] #1 Height follows content measured by scrollHeight, so soft-wrapped lines grow the textarea, not only newlines
- [x] #2 Deleting content shrinks the textarea back down, never below the floor
- [x] #3 With no dragged height the floor is one line; with a dragged height the floor is that height
- [x] #4 Height never exceeds 50 percent of window height; beyond that the textarea scrolls
- [x] #5 Height is recomputed when text changes (typing, paste, history recall, send/clear), when the composer width changes, and on window resize
- [x] #6 Drag handle, localStorage persistence and double-click reset from TASK-30 keep working, with double-click returning the floor to one line
- [x] #7 Unit tests in packages/webview/test cover grow, shrink, floor, ceiling and the drag interaction; pnpm -r test passes
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Composer.tsx: drop rows=min(6,lines); a layout effect measures content height from a hidden mirror copy of the textarea (so the live textarea and the dock never collapse), then sets height = clamp(content, userHeight ?? 0, 50% window). overflowY is chosen from the rendered clientHeight vs scrollHeight, so a dock-flexed textarea still scrolls.
2. A ResizeObserver on the textarea re-measures when its rendered width or height changes from outside (rewrap, permission card taking dock space), ignoring sizes the effect itself produced; window resize also re-measures.
3. Drag handle sets the floor (userHeight); double-click clears it.
4. Tests: test/composer-autosize.test.tsx with stubbed scrollHeight/clientHeight/ResizeObserver.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
sonnet implementer, parent session 9db3762c-31f9-4ac3-9a31-618714274266. Branch worktree-agent-a204808aacc569f63 commit aafdeab: layout effect in Composer.tsx sets height = clamp(scrollHeight, userHeight or 0, 50 percent of window), overflow-y auto past ceiling; re-measures on text, userHeight, window resize, ResizeObserver width change. New test composer-autosize.test.tsx (6); composer-resize (8) still pass; webview suite 936 pass, tsc clean. Unverified: real-browser layout. No design doc mentions composerHeight/auto-grow/rows.

sonnet implementer, parent session 9db3762c-31f9-4ac3-9a31-618714274266. Review fixes: content height now measured on a hidden clone textarea (live textarea never collapsed, so scrollTop and dock/transcript height are untouched); overflowY decided from rendered scrollHeight vs clientHeight; ResizeObserver on the textarea bumps a tick only when its rendered width/height differs from what the layout effect last recorded, so own writes cannot loop. Tests 939 pass, tsc clean. Unverified: real-browser layout, including scrollbar-induced rewrap edge.

[9db3762c-31f9-4ac3-9a31-618714274266] orchestrator: Sonnet review of aafdeab confirmed two bugs: overflow judged from ceiling rather than rendered height (text clipped with no scrollbar when the dock caps the composer), and collapsing the live textarea to height auto per keystroke reset its scrollTop and transiently shrank the dock (risking transcript stick-to-bottom). Fixed in 2c3f274 with a hidden mirror measurement and rendered-height overflow. Merged to main; pnpm -r build exit 0; pnpm -r test all green: protocol 66, session-view 75, transcript 213, webview 939 (composer-autosize + composer-resize included), daemon 1107 passed + 5 skipped, extension 454. Docs: grep of _memory/basicTruths and knowledgeBase/designs for resize/auto-grow/textarea found no composer sizing text; component responsibilities and interfaces unchanged, so no architecture or design update needed. Unverified: real VS Code webview layout (mirror measurement, scrollbar-width rewrap edge at the ceiling boundary); left In Progress pending a manual check.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 0d9a556 on main; ACs and DoD already ticked. Owner chose to close; real-browser layout was not separately verified.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Composer textarea height follows content (including soft-wrapped lines) using a hidden mirror measurement, with the dragged height as the floor (default one line) and a 50 percent of window ceiling; re-measures on text, width and window resize; TASK-30 handle, persistence and double-click reset kept. Merged as 0d9a556 after review fixes; pnpm -r build and test green. Real-browser layout not separately verified; closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->

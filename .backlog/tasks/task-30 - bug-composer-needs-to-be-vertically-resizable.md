---
id: TASK-30
title: '[bug] composer needs to be vertically resizable'
status: Done
assignee:
  - '@claude'
created_date: '2026-08-25 18:07'
updated_date: '2026-09-04 02:26'
labels: []
dependencies: []
ordinal: 51000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer textarea only auto-grows with line count (rows = min(6, lines)), so the user cannot make the input taller to compose or review a long message. Make the composer vertically resizable by dragging, with the chosen height kept across webview reloads.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A drag handle on the top edge of the composer shell changes the textarea height while dragging with the mouse (pointer events), growing when dragged up and shrinking when dragged down.
- [x] #2 The height is clamped: never below the one-line auto height and never above a fraction of the window height so the transcript stays visible.
- [x] #3 The chosen height persists in localStorage (same fallback pattern as composer history) and is restored on mount.
- [x] #4 Double-clicking the handle clears the user height and returns the textarea to auto-grow by line count.
- [x] #5 When no user height is set, the existing auto-grow behaviour is unchanged.
- [x] #6 Unit tests in packages/webview/test cover drag, clamp, persist/restore, and double-click reset; pnpm -r test passes.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Composer.tsx: add a resize handle div above the textarea, a userHeight state read from localStorage on mount, pointer-down/move/up handlers that set height from drag delta with clamping, double-click resets.
2. Apply the height as an inline style on the textarea (overrides rows); keep rows for auto mode.
3. style.css: .composer-resize-handle styled as a thin row-resize strip at the shell top edge.
4. Tests: test/composer-resize.test.tsx.
5. Sonnet agent implements in a worktree; Sonnet review; merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] orchestrator: Sonnet review of be6c0a8 found: restored height not re-clamped to current window; fixed textarea height can overflow the dock max-height (no overflow rule); no pointercancel handler; side effect inside setState updater; popover z-index could cover the handle. Sent back to the implementer for a follow-up commit. Deferred (not in scope): keyboard-operable separator, measuring the true one-line min height instead of the 24px constant.

[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] implementer (be6c0a8): added drag-to-resize handle (.composer-resize-handle) above the composer textarea in Composer.tsx, with localStorage-backed height persistence (vsagent.composerHeight) following the prompt-history storage pattern, clamped to 24px..50 percent of window height. Double-click resets to auto-grow. Added test/composer-resize.test.tsx (7 tests) and handle CSS in style.css. tsc --noEmit clean.

[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] implementer (5389580): review follow-up: clamp restored height on mount plus a window resize listener that re-clamps; .composer and .composer textarea changed from flex:none to flex:0 1 auto with min-height:0 so a tall dragged textarea shrinks within the dock max-height instead of spilling into the transcript; onPointerCancel shares the endResize cleanup with onPointerUp; dragged height tracked in draggedHeightRef and written on pointerup/cancel instead of inside the setUserHeight updater; handle z-index:11 above suggest-popover z-index:10; corrected the setPointerCapture fallback comment. Added a clamps-restored-height-on-mount test (8 total). tsc --noEmit clean.

[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] orchestrator: merged as 8b5d695 on main. pnpm -r build exit 0; pnpm -r test: protocol 45, session-view 73, transcript 211, webview 791 (incl. composer-resize 8), daemon 517 passed + 2 skipped (live.test.ts, pre-existing), extension 303; all green. Unverified: no manual drag in a real VS Code webview; layout-level behaviour (dock shrink, handle over popover) rests on the CSS reasoning, not on a browser check.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 02:09
---
session: a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68
starting: add a drag handle on the top edge of the composer so its input height can be set by the user and persists across reloads
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added a drag handle on the top edge of the composer shell (Composer.tsx, style.css) that sets the textarea height with pointer events, clamped between 24px and half the window height and re-clamped on window resize and on restore; the height persists in localStorage under vsagent.composerHeight with the same in-memory fallback as prompt history, and double-clicking the handle returns to line-count auto-grow. The composer and textarea now shrink within the dock max-height instead of overflowing it. Verified by test/composer-resize.test.tsx (8 tests) and the full workspace build and suite (1940 tests passing). Not verified by hand in a live VS Code webview.
<!-- SECTION:FINAL_SUMMARY:END -->

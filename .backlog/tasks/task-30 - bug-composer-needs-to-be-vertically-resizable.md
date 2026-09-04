---
id: TASK-30
title: '[bug] composer needs to be vertically resizable'
status: To Do
assignee: []
created_date: '2026-08-25 18:07'
updated_date: '2026-09-04 02:23'
labels: []
dependencies: []
ordinal: 51000
---

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] implementer: added drag-to-resize handle (.composer-resize-handle) above the composer textarea in Composer.tsx, with localStorage-backed height persistence (vsagent.composerHeight) following the existing prompt-history storage pattern, clamped to 24px..50 percent of window height. Double-click resets to auto-grow. Added packages/webview/test/composer-resize.test.tsx (7 tests, all passing) and CSS for the handle in style.css. tsc --noEmit -p tsconfig.json passes clean after building @vsagent/protocol and @vsagent/session-view workspace deps which were unbuilt going in. composer-triggers.test.tsx and composer-history.test.tsx (37 tests) still pass.

[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] implementer: follow-up on 7f5c4de per review findings: clamp restored height on mount (readComposerHeight then clampHeight) plus a window resize listener that re-clamps a defined userHeight; dock overflow backstop by changing .composer and .composer textarea from flex:none to flex:0 1 auto with min-height:0 so a tall dragged textarea shrinks within the dock's max-height instead of spilling into the transcript; onPointerCancel now shares the endResize cleanup with onPointerUp so an interrupted drag does not leave resizing stuck or the height unpersisted; the dragged height is now tracked in draggedHeightRef and written on pointerup/cancel instead of inside the setUserHeight updater; composer-resize-handle got z-index:11 (above suggest-popover's z-index:10) so the popover can never cover the drag strip; corrected the setPointerCapture fallback comment to say the try/catch only prevents a throw in a DOM without capture support, not that the drag fully works without it. Added a clamps-restored-height-on-mount test (8 tests total, all passing). tsc --noEmit -p tsconfig.json exits 0.
<!-- SECTION:NOTES:END -->

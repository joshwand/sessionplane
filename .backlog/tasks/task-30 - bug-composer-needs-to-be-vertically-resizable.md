---
id: TASK-30
title: '[bug] composer needs to be vertically resizable'
status: To Do
assignee: []
created_date: '2026-08-25 18:07'
updated_date: '2026-09-04 02:15'
labels: []
dependencies: []
ordinal: 51000
---

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a2fd6bdd-63f9-47a3-bf9c-5e819fcc5e68] implementer: added drag-to-resize handle (.composer-resize-handle) above the composer textarea in Composer.tsx, with localStorage-backed height persistence (vsagent.composerHeight) following the existing prompt-history storage pattern, clamped to 24px..50 percent of window height. Double-click resets to auto-grow. Added packages/webview/test/composer-resize.test.tsx (7 tests, all passing) and CSS for the handle in style.css. tsc --noEmit -p tsconfig.json passes clean after building @vsagent/protocol and @vsagent/session-view workspace deps which were unbuilt going in. composer-triggers.test.tsx and composer-history.test.tsx (37 tests) still pass.
<!-- SECTION:NOTES:END -->

---
id: TASK-85
title: clicking non-code markdown links causes error
status: Done
assignee:
  - '@codex'
created_date: '2026-09-19 16:37'
updated_date: '2026-09-20 21:56'
labels: []
dependencies: []
modified_files:
  - packages/extension/src/chat-panel.ts
  - packages/extension/test/chat-panel-open-file.test.ts
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
e.g. Could not open /Users/dev/work/misc/comfyui-minimax-i2v-auto-prompt-hearmeman/webui/outputs/qwen-validation/scene_edit-0.png: CodeExpectedError: cannot open file:///Users/dev/work/misc/comfyui-minimax-i2v-auto-prompt-hearmeman/webui/outputs/qwen-validation/scene_edit-0.png. Detail: File seems to be binary and cannot be opened as text
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Clicking an absolute local link without a source line opens it through VS Code's normal resource editor, including binary files such as images.
- [x] #2 Local source links with an explicit line still open as text and reveal the requested line.
- [x] #3 Open failures continue to surface a warning without an unhandled rejection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add focused extension-host coverage for generic local resources and line-addressed source links.
2. Route links without line metadata through VS Code’s normal resource-opening command while retaining text-editor navigation for explicit line links.
3. Run focused extension tests, then the workspace build and test suite; reconcile architecture/design documentation if responsibilities or interfaces changed.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0c0c8-1106-7fb1-a6d5-7ae3afae05f8] Implemented and merged commit 17628e9 via merge 7b1b8d7. Links without line metadata now use VS Code’s generic resource editor; explicit line links retain text navigation. Verification: pnpm build passed; extension suite passed 403/403; the full workspace run exposed six unrelated daemon timeouts under concurrent load, and all six affected files passed when rerun serially (136/136). The initial sandbox-only EPERM failures also cleared with normal test permissions. Reviewed systemArchitecture.md and affected designs; no documentation update is needed because component ownership, interfaces, and data flow are unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-20 21:46
---
executor: codex
session: 01a0c0c8-1106-7fb1-a6d5-7ae3afae05f8
starting: reproduce and fix markdown local-file links that incorrectly force binary resources through the text editor
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0c0c8-1106-7fb1-a6d5-7ae3afae05f8] Fixed markdown local-resource links so files without a line number open through VS Code’s normal resource editor, allowing images and other binary resources to open, while line-addressed source links still reveal and select the requested text line. Added host regression coverage for generic resources, line navigation, and warning handling. Verified with pnpm build, 403 extension tests, and serial reruns of all daemon files that timed out under full-suite contention.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-58
title: 'search - remove hideous thing, support native cmd+f etc'
status: Done
assignee:
  - '@codex'
created_date: '2026-09-05 04:37'
updated_date: '2026-09-08 02:57'
labels: []
dependencies: []
modified_files:
  - packages/extension/README.md
  - packages/extension/src/chat-panel.ts
  - packages/extension/test/chat-panel-attachments.test.ts
  - packages/extension/test/chat-panel-title.test.ts
  - packages/extension/test/vscode-stub.ts
  - packages/webview/src/App.tsx
  - packages/webview/src/SessionSearch.tsx
  - packages/webview/src/bridge.ts
  - packages/webview/src/style.css
  - packages/webview/test/acceptance-bugs.test.tsx
  - packages/webview/test/jump-app.test.tsx
ordinal: 12000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implemented and merged: removed the custom in-session search bar and its routing; enabled the VS Code native Cmd/Ctrl+F widget. Retained sidebar search across full persisted transcripts and jump-to-hit behavior.

Native find searches only currently rendered content in the virtualized chat. It does not search unloaded history or collapsed content. Use sidebar search for full transcript history. TASK-20 remains the queue for existing full-transcript search decisions; replacing the in-session bar does not resolve them.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Trace the session-only custom search component, state, styles, and tests separately from sidebar search.
2. Remove that session-only UI and enable the WebviewPanel native find widget.
3. Preserve virtualized rendering and sidebar cross-session search/jump behavior.
4. Run focused UI/extension tests and build; audit removed test counts, log evidence, and commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c /root/task47] Removed only the session-local SessionSearch UI, host routing, bridge variants, styles, and its three dedicated tests. Enabled WebviewPanel native find widget and retained sidebar full-transcript search/jump. Documented that native find sees only the virtualized rendered window. Restored unrelated Codex diff-card and subagent-lane coverage after review. Focused test count: 40 now versus 43 before (-3: remove 3 retired-search tests; add custom-bar-absent and native-widget tests). Verified session-view/protocol builds, webview+extension focused tests, webview build, and extension build.

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Reviewed and merged with ancestry preserved. Parent independently ran targeted regressions, pnpm build, and pnpm -r test on integrated main: 2109 passed, 4 existing skips. No material findings remain after integration review.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Backlog reconciliation: replaced stale/placeholder description with implemented behavior and explicit limits. Status remains Done. The recorded pnpm build / 2109 passed, 4 skipped result is the 2026-09-06 integrated checkpoint, not a fresh full-suite run on today's later commits. No live multi-window/keyboard/real-runner environment acceptance is claimed by this reconciliation. Related unfinished work remains on its own existing tasks.
<!-- SECTION:NOTES:END -->

<!-- SECTION:DESCRIPTION:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-06 19:00
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task47
starting: replace session webview custom search with VS Code native find while retaining sidebar transcript search.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] Enabled native Cmd/Ctrl+F and removed custom in-session search UI/routing. Sidebar full-history search retained. Native find searches rendered virtualized content only, documented in extension README. Widget, DOM, and jump tests passed; removed only obsolete search coverage. Merged into main; pnpm build and full suite (2109 passed, 4 skipped) verified.
<!-- SECTION:FINAL_SUMMARY:END -->

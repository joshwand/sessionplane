---
id: TASK-47
title: >-
  when >1 window open, when i answer AskQuestion/permission questions, later,
  when i switch to another window, there are a bunch of old notifications
  stacked up.
status: Done
assignee:
  - '@codex'
created_date: '2026-09-03 03:56'
updated_date: '2026-09-06 19:22'
labels: []
dependencies: []
modified_files:
  - packages/extension/src/permission-notification.ts
  - packages/extension/src/chat-panel.ts
  - packages/extension/test/permission-notification.test.ts
  - packages/extension/test/chat-panel-permission.test.ts
  - packages/extension/test/vscode-stub.ts
priority: high
type: bug
ordinal: 9000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect the existing permission notification helper, chat-panel request/resolution wiring, and tests.
2. Add a per-request notification lifecycle that prevents an answered request from remaining actionable in another window.
3. Wire request resolution into the helper with minimal chat-panel changes and cover the cross-window ordering case.
4. Run focused extension tests and compile checks; record evidence and commit the verified increment.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c /root/task47] Implemented a per-request PermissionNotificationController, gated permission toasts to vscode.window.state.focused, and invalidate local toasts on permission.resolved. VS Code showInformationMessage exposes no dismissal handle, so the focus gate avoids queued inactive-window prompts and invalidation prevents stale actions. Verified: pnpm --filter @vsagent/protocol build && pnpm --filter vsagent exec vitest run test/permission-notification.test.ts test/chat-panel-permission.test.ts (36 passing); pnpm --filter vsagent build.

[01a07812-63a6-7af0-9697-6335a841bf8c /root/task47] Review follow-up: deduplicate an already-pending request and release its controller entry when a toast is dismissed. Re-ran focused tests (37 passing) and extension build.

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Reviewed and merged with ancestry preserved. Parent independently ran targeted regressions, pnpm build, and pnpm -r test on integrated main: 2109 passed, 4 existing skips. No material findings remain after integration review.
<!-- SECTION:NOTES:END -->

<!-- SECTION:DESCRIPTION:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-06 18:56
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task47
starting: trace permission notification lifecycle across VS Code windows and replace stale prompts when requests resolve elsewhere.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] Prevented inactive-window permission notification buildup; remotely resolved requests make pending toast actions inert. Independently verified 37 notification/panel tests and final full suite. VS Code cannot programmatically dismiss an already-visible toast. Merged into main; pnpm build and full suite (2109 passed, 4 skipped) verified.
<!-- SECTION:FINAL_SUMMARY:END -->

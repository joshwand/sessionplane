---
id: TASK-63
title: '"new session" command should default to current workspace.'
status: Done
assignee:
  - '@codex'
created_date: '2026-09-06 18:53'
updated_date: '2026-09-08 02:57'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implemented and merged: New Session uses the current workspace. A single open folder is used directly; multi-root uses the active editor's workspace folder or asks among open folders. Cancelling stops creation. Only an empty window falls back to recents/browse.

Added vsagent.newSessionInAnotherWorkspace (New Session in Another Workspace) for the explicit recent-project/browse flow. Sidebar New Session Here still uses its selected project. TASK-44 resolves cwd before the profile picker so folder environment settings are available.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Resolve a normal New Session cwd from the current workspace: single folder directly; active-editor folder in multi-root; otherwise prompt among open folders; retain recent/browse fallback only for an empty window.
2. Keep sidebar project creation unchanged and add an explicit command that always invokes the existing recent/browse picker.
3. Register the command, cover workspace-cwd selection behavior, and run focused extension tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07814-98e6-7b13-b78e-fce023e364f6] Research: createSession currently calls pickSessionCwd whenever no explicit sidebar project path is supplied. The existing picker is the desired implementation for the new other-workspace command; workspace selection needs a tri-state result so cancelling a multi-root choice does not fall through to recents.

[01a07814-98e6-7b13-b78e-fce023e364f6] Implemented: normal New Session now uses a sole workspace folder directly; for multi-root it uses the active editor's matching folder or prompts among open folders; an empty window alone falls back to recent/browse. Cancelled multi-root selection stops creation. Added `vsagent.newSessionInAnotherWorkspace`, which always opens the existing recent/browse picker, without changing sidebar project creation. Registered the manifest command and added four chooser tests. Verified `pnpm --filter @vsagent/protocol build`, `pnpm --filter @vsagent/session-view build`, `pnpm --filter vsagent exec vitest run test/workspace-session-cwd.test.ts` (4 passed), and `pnpm --filter vsagent build`. Packaging test was not a valid clean-worktree check because its required generated `dist/webview` is absent.

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Reviewed and merged with ancestry preserved. Parent independently ran targeted regressions, pnpm build, and pnpm -r test on integrated main: 2109 passed, 4 existing skips. No material findings remain after integration review.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Backlog reconciliation: replaced stale/placeholder description with implemented behavior and explicit limits. Status remains Done. The recorded pnpm build / 2109 passed, 4 skipped result is the 2026-09-06 integrated checkpoint, not a fresh full-suite run on today's later commits. No live multi-window/keyboard/real-runner environment acceptance is claimed by this reconciliation. Related unfinished work remains on its own existing tasks.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-06 19:00
---
executor: codex
parent session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task53
agent thread: 01a07814-98e6-7b13-b78e-fce023e364f6
starting: implement workspace-aware default new-session cwd and an explicit another-workspace command.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] New Session defaults to the current workspace (single folder, active-editor folder, or multi-root chooser). Added New Session in Another Workspace for recents/browse; cancellation and empty-window behavior covered by four tests. Merged into main; pnpm build and full suite (2109 passed, 4 skipped) verified.
<!-- SECTION:FINAL_SUMMARY:END -->

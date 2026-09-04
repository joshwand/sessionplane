---
id: TASK-41
title: clicking session in sidebar should *soft-open* session
status: Done
assignee:
  - '@claude'
created_date: '2026-08-28 00:34'
updated_date: '2026-09-04 06:34'
labels:
  - sidebar
  - ux
dependencies: []
ordinal: 6000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
(like vscode file explorer behavior)
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Mark ordinary sidebar session-row activations as soft opens.
2. Maintain one replaceable soft-open chat panel in the extension host.
3. Preserve durable behavior for explicit, search, task, subagent, command, and new-session opens.
4. Test message routing and panel replacement/promotion lifecycle.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[unavailable-in-codex] Subagent implemented and committed TASK-41 as 21005da. Root reviewed the message contract, routing, and panel lifecycle diff; git diff --check passes. Design constraint: VS Code exposes no native WebviewPanel preview/pinned API, so the implementation provides one replaceable sidebar-click slot without synthetic double-click pinning.

[unavailable-in-codex] Final branch validation passed: full workspace 1,951 tests passed / 2 live tests skipped; production build passed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 06:21
---
session: unavailable-in-codex
starting: queued for the same isolated subagent after TASK-49
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Sidebar session clicks now use one replaceable soft-open panel slot; explicit/search/task/subagent/new-session opens remain durable, and explicitly reopening a soft panel promotes it. Verified by routing and lifecycle tests, full workspace suite (1,951 passed / 2 skipped), and production build. Implemented in worktree branch task-49-41-37, commit 21005da.
<!-- SECTION:FINAL_SUMMARY:END -->

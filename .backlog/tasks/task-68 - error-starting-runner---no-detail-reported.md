---
id: TASK-68
title: error starting runner - no detail reported
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 17:13'
updated_date: '2026-09-26 22:10'
labels: []
dependencies: []
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Release 0.3.3: Claude custom-provider requests fail with no Output-channel message; daemon.log records runner error with no detail reported. Preserve available Claude failure details so the underlying provider problem can be diagnosed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude failed API results retain provider text and available structured diagnostics
- [x] #2 Empty failure text has an informative fallback; successful turns and prior-turn isolation remain correct
- [x] #3 Regression tests verify runner details reach daemon log and session status
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct failed-result detail extraction with regression tests. 2. Independently review, build and run workspace tests. 3. Merge and reconcile documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0dfb3-ddab-7f50-8003-f48677d407d9] Agent /root/claude_error_fix (codex, GPT-5.6-Terra), isolated worktree /private/tmp/vsagent-claude-errors, committed 8d5f4e5. Preserves failed result text, HTTP/code/subtype fallback and explicitly error-marked assistant text; resets per turn. Parent reviewed implementation and requested successful-turn/empty-error/stale-text regression cases. Agent daemon build and 18 focused tests passed; parent independent workspace build passed and full suite is running.

[01a0dfb3-ddab-7f50-8003-f48677d407d9] Parent reviewed and merged 8d5f4e5 with merge a204fad. Independent pnpm build passed; pnpm -r test passed 2640 tests, 5 skipped, across all six packages. Initial sandboxed test run was stopped after localhost listen EPERM; unrestricted rerun passed. Six new runner regression cases plus existing status-detail-rpc tests verify extraction and daemon log/session propagation. Packaged vsagent-0.3.3-claude-error-fix.vsix and checked its daemon bundle matches verified build. Updated _memory/knowledgeBase/designs/session-profile-selection.md. Reviewed systemArchitecture.md: no update needed because ownership, interfaces, lifecycle and routing are unchanged. Underlying work-machine provider rejection remains unverified until retry with diagnostic build.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-26 21:59
---
executor: codex
session: 01a0dfb3-ddab-7f50-8003-f48677d407d9
starting: reproduce and fix dropped Claude failure details.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0dfb3-ddab-7f50-8003-f48677d407d9] Fixed missing Claude error diagnostics, including success-subtype API failures, structured fallbacks and per-turn isolation. Merged to main; build and 2640 tests passed (5 skipped). Local patched VSIX prepared; install/reload and restart daemon to diagnose the original provider failure.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-77
title: Hide irrelevant background-work UI in new sessions
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 17:15'
updated_date: '2026-09-16 17:23'
labels: []
dependencies: []
type: bug
ordinal: 176152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
New sessions show an expanded background-work panel and Agents/Detached chips solely because inspection is unsupported or incomplete. Keep these surfaces absent until session work makes them relevant.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Fresh sessions with no agent or job evidence show neither background dock nor Agents/Detached chips, including unavailable and incomplete discovery states
- [x] #2 Real agent and detached job work remains visible with appropriate stale or partial diagnostics
- [x] #3 Regression tests cover empty new sessions and relevant work
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Gate dock and composer work visibility on evidence of relevant session work; preserve actionable diagnostics for existing work; add focused regressions and verify build and suite.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] executor: codex; agent empty_background implementing isolated UI fix in /private/tmp/vsagent-empty-background.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Implementer /root/empty_background (codex) committed d72fc08; parent reviewed and fast-forward merged to main, then removed clean worktree/branch. Parent verified workspace build; protocol 49, session-view 73, transcript 213, webview 855, extension 373 tests passed. Full daemon run: 927 passed, 7 failed, 4 skipped; all 7 failing files passed serial recheck (109 tests). Sandbox loopback restrictions required unrestricted daemon/extension tests. No test count reduction: two dock regressions added, composer obsolete empty-state expectations updated.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Fixed new-session clutter: dock and category badges require actual work records; existing work diagnostics and focus behavior remain. Merged d72fc08. Build and UI tests passed; seven daemon failures passed serial recheck.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-79
title: Report current agents when optional task-tree inspection is unavailable
status: Done
assignee:
  - '@codex'
created_date: '2026-09-16 17:24'
updated_date: '2026-09-16 17:33'
labels: []
dependencies: []
type: bug
ordinal: 177152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Screenshot shows an active Codex subagent in the transcript while the composer work summary reports unavailable counts. Current task-tree projection is gated by VSAGENT_DETACHED_JOBS, while normal session task summaries already report agents. Restore accurate current-agent reporting without requiring optional detached-job infrastructure.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Current session subagents appear in work summary when task-tree inspection is unavailable; fresh empty sessions remain uncluttered
- [x] #2 Live task completion and authoritative task-tree availability update counts without duplicates or invented lifetime/control claims
- [x] #3 Regression tests exercise session updates through App and preserve separate detached job reporting
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Use existing session task facts as a conservative fallback in the shared work-summary selection when task-tree facts are unavailable; wire App session updates, preserve authoritative projection and verify regression tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] executor codex; starting screenshot mismatch follow-up to TASK-77.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Implementer /root/current_work, executor codex, commits 6c9e78a and df2ef68 reviewed and merged with ancestry to main. Existing session task feed supplies scoped agent count only when tree is unavailable, without fabricated lifetime/control facts or duplicated job aggregation. App regression proves running/completed updates and authoritative tree transition. Parent workspace build passed; full suite in progress with one worker per package.

[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Parent independently verified workspace build and webview 857 tests, extension 373, protocol 49, session-view 73, transcript 213. Full suite with one worker per package: daemon 930 passed, 4 failed, 4 skipped across 3 failing files (timing/supervisor checks in unchanged daemon code). No daemon changes included. Webview count increased by two tests. Completed worktree/branch removed after ancestry-preserving merge.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ab34-b6c5-7b23-a8e0-37e43ba60d92] Fixed active-agent mismatch using existing session task updates whenever optional task-tree inspection is unavailable. Displays scoped current-session count, follows completion, keeps detached jobs separate, and switches to authoritative tree without double counting. Merged 6c9e78a and df2ef68; build and all UI/extension checks pass. Full suite has four daemon timing/supervisor failures. Installed extension unchanged.
<!-- SECTION:FINAL_SUMMARY:END -->

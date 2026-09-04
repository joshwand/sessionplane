---
id: TASK-49
title: 'new session command - split (this workspace, other workspace)'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-04 01:58'
updated_date: '2026-09-04 06:34'
labels: []
dependencies: []
ordinal: 7000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
the new session command needs to be split into two commands-- one that defaults to a new sesion in the currently open workspace, and another that lets you create a session in an arbirtrary project
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Resolve the primary open workspace folder as the default cwd.
2. Route the existing New Session command to that cwd while preserving empty-window fallback.
3. Add a separate arbitrary-project command using the existing picker.
4. Add focused manifest and routing tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[unavailable-in-codex] Subagent implemented and committed TASK-49 as f8da8cb. Changed extension command contributions/routing and added focused tests. Subagent verified extension build and 307-test suite. Root review found the focused 4 assertions pass; Vitest then hit a sandbox-only EPERM writing its cache, so final verification will run outside that restriction.

[unavailable-in-codex] Final branch validation passed: full workspace 1,951 tests passed / 2 live tests skipped; production build passed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 06:21
---
session: unavailable-in-codex
starting: subagent in task-49-41-37 worktree implementing the three requested UI tasks sequentially; beginning with TASK-49
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Split New Session into a current-workspace default and a separate arbitrary-project command, preserving empty-window picker fallback and project-row behavior. Verified by focused routing/manifest tests, full workspace suite (1,951 passed / 2 skipped), and production build. Implemented in worktree branch task-49-41-37, commit f8da8cb.
<!-- SECTION:FINAL_SUMMARY:END -->

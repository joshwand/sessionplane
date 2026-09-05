---
id: TASK-41
title: clicking session in sidebar should *soft-open* session
status: Pending Review
assignee:
  - '@codex'
created_date: '2026-08-28 00:34'
updated_date: '2026-09-05 06:05'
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
1. Review the unmerged TASK-41 implementation and dependencies. 2. Integrate only the relevant commit, preserving unrelated work. 3. Run focused tests, workspace tests, and production build; record integration and verification.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[unavailable-in-codex] Subagent implemented and committed TASK-41 as 21005da. Root reviewed the message contract, routing, and panel lifecycle diff; git diff --check passes. Design constraint: VS Code exposes no native WebviewPanel preview/pinned API, so the implementation provides one replaceable sidebar-click slot without synthetic double-click pinning.

[unavailable-in-codex] Final branch validation passed: full workspace 1,951 tests passed / 2 live tests skipped; production build passed.

[01a07028-6669-7982-a7ea-625789b58b78] Root cause: prior completion was recorded without integration; main lacked all TASK-41 code. Cherry-picked source 21005dad7a9f0ddc39d6e695f046bd9a83cfde64 as 3688a17 because task-49-41-37 also contains unrelated TASK-49 and TASK-37 commits. Preserved newer Codex/session-root bookkeeping when resolving two conflicts. Focused extension tests: 78 passed. Production build passed. Initial full suite was blocked by sandbox process/socket permissions; rerunning with escalation. Source worktree retained because other commits remain unintegrated.

[01a07028-6669-7982-a7ea-625789b58b78] Integrated-tree verification: full workspace suite 2,070 passed / 4 skipped; production build passed; git diff --check passed. Awaiting live verification after loading the rebuilt extension; user asked whether installed extension or Development Host so activation instructions can match their setup.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-04 06:21
---
session: unavailable-in-codex
starting: queued for the same isolated subagent after TASK-49
---

created: 2026-09-05 06:02
---
executor: codex
session: 01a07028-6669-7982-a7ea-625789b58b78
starting: Investigate failed soft-open; commit 21005da exists only on unmerged task-49-41-37 branch. Working directory: /Users/dev/work/vsagent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07028-6669-7982-a7ea-625789b58b78] Corrected premature completion: soft-open implementation had never reached main. Integrated source 21005da as 3688a17, retaining newer panel bookkeeping. Sidebar clicks now route to the replaceable panel slot. Full workspace tests: 2,070 passed / 4 skipped; production build passed. Pending Review until the rebuilt extension is loaded and sidebar behavior is confirmed live.
<!-- SECTION:FINAL_SUMMARY:END -->

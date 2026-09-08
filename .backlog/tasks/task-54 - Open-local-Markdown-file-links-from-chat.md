---
id: TASK-54
title: Open local Markdown file links from chat
status: Done
assignee:
  - '@codex'
created_date: '2026-09-05 02:22'
updated_date: '2026-09-05 02:23'
labels: []
dependencies: []
type: bug
ordinal: 67000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Local Markdown links look clickable but do not open VS Code files. Route absolute file links, including line suffixes and encoded spaces, through the existing editor bridge.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Clicking an absolute local Markdown link opens the file at its optional line number.
- [x] #2 Encoded paths and nested link labels work; external links and sanitized unsafe markup retain existing behavior.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Add delegated Markdown link clicks using the existing openFile bridge; parse absolute paths and optional line references; verify with renderer interaction tests and webview build.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
session: Codex conversation on 2026-09-04 about the acceptance checklist link; CLAUDE_CODE_SESSION_ID and CODEX_THREAD_ID are absent from this shell. Starting: connect Markdown file links to editor navigation.

session: Codex acceptance-checklist-link conversation, 2026-09-04 (session ID variables unavailable). Added delegated local absolute path clicks, :line and #Lline handling, and URI decoding after suffix parsing. Eleven DOM interaction tests pass, covering nested labels, encoded spaces/colons, literal percent signs, external links, and sanitization. The initial suite ran all 810 tests: 799 existing tests passed; six new assertions used a matcher unavailable in Vitest 2. Replaced that matcher and reran all 11 new tests successfully. Webview TypeScript and production build pass. Live Extension Development Host click remains for user retry after reload.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
session: Codex acceptance-checklist-link conversation, 2026-09-04 (session ID variables unavailable). Fixed local Markdown links by sending file paths and optional line numbers to the existing openFile editor bridge. Verified with 11 passing DOM tests, 799 passing existing webview tests, and a successful production build.
<!-- SECTION:FINAL_SUMMARY:END -->

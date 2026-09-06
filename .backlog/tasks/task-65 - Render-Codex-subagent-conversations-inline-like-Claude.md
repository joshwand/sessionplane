---
id: TASK-65
title: Render Codex subagent conversations inline like Claude
status: Done
assignee:
  - '@codex'
created_date: '2026-09-06 23:09'
updated_date: '2026-09-06 23:24'
labels:
  - codex
  - subagents
  - webview
dependencies: []
type: bug
ordinal: 76000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
User screenshots show Codex SUB cards with path labels, no metrics or inline conversation, and a plain Open agent conversation button while Claude SUB cards show summaries and expandable transcripts. Restore shared inline presentation and live child content using supported Codex data.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Codex subagent cards show inline child conversation using the shared subagent presentation
- [x] #2 Available child summary metrics and meaningful labels appear without fabricated data
- [x] #3 Child updates and completion render correctly with regression coverage; Claude behavior is preserved
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Trace child feed and shared card data. 2. Implement bounded child hydration and shared presentation in an isolated delegated worktree. 3. Review, run build and workspace tests, and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078f8-f092-77c2-9384-a37f33879596] executor: codex; agent: /root; starting screenshot parity fix. Related TASK-18.3 is Done; TASK-8 is broader Extension Host acceptance.

[01a078f8-f092-77c2-9384-a37f33879596] codex_subcards (GPT-5.6-Terra), isolated /private/tmp/vsagent-codex-subcards: checkpoint 834b7f5 adds bounded child hydration and shared controls. Parent independently built full workspace successfully. Focused tests passed; full suite hit sandbox restrictions on process/socket checks and needs elevated rerun. Review found follow-up status, older-page live updates, and hydration merge/retry edge cases; agent addressing before integration.

[01a078f8-f092-77c2-9384-a37f33879596] Reviewed follow-ups 240c902 and f325cb7: fixed immutable streaming replacements, per-item hydration reconciliation, cold status preservation, follow-up turns, paged-card updates and shutdown waiters. Parent independently ran full workspace build and all 2,115 tests passed (4 opt-in skips), with elevated process/socket access. UI status wording consistency is the last narrow fix before integration.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a078f8-f092-77c2-9384-a37f33879596] Fixed and merged as b38b74e. Codex SUB cards now hydrate bounded inline child conversations, stream immutable updates, show available real names/models and step summaries, and share styled navigation/Follow controls. Cold completion, subsequent turns, older-page updates, hydration races and shutdown are covered. Parent verified full workspace build and 2,115 passing tests (4 opt-in skips) before final isolated label fix; rebuilt integrated main and independently passed all 4 UI acceptance tests afterward. Missing provider token/duration data remains absent. Existing unrelated edits preserved.
<!-- SECTION:FINAL_SUMMARY:END -->

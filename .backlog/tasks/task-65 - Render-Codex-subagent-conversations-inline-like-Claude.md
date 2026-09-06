---
id: TASK-65
title: Render Codex subagent conversations inline like Claude
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-06 23:09'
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
- [ ] #1 Codex subagent cards show inline child conversation using the shared subagent presentation
- [ ] #2 Available child summary metrics and meaningful labels appear without fabricated data
- [ ] #3 Child updates and completion render correctly with regression coverage; Claude behavior is preserved
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Trace child feed and shared card data. 2. Implement bounded child hydration and shared presentation in an isolated delegated worktree. 3. Review, run build and workspace tests, and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a078f8-f092-77c2-9384-a37f33879596] executor: codex; agent: /root; starting screenshot parity fix. Related TASK-18.3 is Done; TASK-8 is broader Extension Host acceptance.
<!-- SECTION:NOTES:END -->

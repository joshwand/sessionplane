---
id: TASK-68
title: error starting runner - no detail reported
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 17:13'
updated_date: '2026-09-26 21:59'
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
- [ ] #1 Claude failed API results retain provider text and available structured diagnostics
- [ ] #2 Empty failure text has an informative fallback; successful turns and prior-turn isolation remain correct
- [ ] #3 Regression tests verify runner details reach daemon log and session status
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Correct failed-result detail extraction with regression tests. 2. Independently review, build and run workspace tests. 3. Merge and reconcile documentation.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-26 21:59
---
executor: codex
session: 01a0dfb3-ddab-7f50-8003-f48677d407d9
starting: reproduce and fix dropped Claude failure details.
---
<!-- COMMENTS:END -->

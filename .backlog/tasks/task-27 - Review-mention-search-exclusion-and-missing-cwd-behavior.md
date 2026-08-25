---
id: TASK-27
title: Review mention-search exclusion and missing-cwd behavior
status: To Do
assignee: []
created_date: '2026-08-24 06:09'
labels:
  - decision
  - mentions
  - search
dependencies: []
type: task
ordinal: 47000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Current mention search deliberately ignores VS Code files.exclude and search.exclude, does not follow symlinks, and returns no results when the session cwd is gone. These are product behaviors, not regressions; change only after an explicit UX decision.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 files.exclude and search.exclude behavior is explicitly approved or revised
- [ ] #2 Symlink traversal behavior is explicitly approved or revised
- [ ] #3 Missing-cwd behavior is explicitly approved or revised
- [ ] #4 Any revisions preserve bounded, safe search behavior
<!-- AC:END -->

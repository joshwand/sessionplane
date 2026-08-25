---
id: TASK-8
title: B22 Live-tail and view subagents from session and tree views
status: To Do
assignee: []
created_date: '2026-08-24 06:04'
updated_date: '2026-08-24 06:09'
labels:
  - next
  - acceptance
  - subagents
  - sidebar
dependencies: []
type: task
ordinal: 8000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Run the end-to-end acceptance check for live-tailing and viewing subagents from both the session surface and sidebar tree. DP1-c already built B4/B6 historical rows and navigation; a settled sidecar is necessarily read-only. The remaining work is live acceptance, coordinated with B47 and the live check still owed after B37.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A live subagent can be opened from the session UI while it is running
- [ ] #2 A live subagent can be opened from the sidebar tree while it is running
- [ ] #3 The view continues updating through completion
- [ ] #4 The result is verified in an Extension Host and recorded
<!-- AC:END -->

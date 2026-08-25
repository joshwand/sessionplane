---
id: TASK-20
title: B43 Review transcript-search follow-up decisions
status: To Do
assignee: []
created_date: '2026-08-24 06:08'
labels:
  - decision
  - search
  - follow-up
dependencies: []
type: task
ordinal: 40000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Review five choices left after B43 shipped: workspace scope uses sessionIds rather than projectPath; distant hits walk backward from the tail within a 16 MB budget rather than seeking directly; a ready-before-subscribe race is shared with openSubagent; SidebarSearch.fields is write-only outside tests; and exactly maxHitsPerSession results may show a cap note without proven truncation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Alex signs off on sessionIds workspace scope or an alternative is specified and documented
- [ ] #2 Direct seek versus backward paging for distant hits is decided
- [ ] #3 The shared ready-before-subscribe race is either fixed once or explicitly accepted
- [ ] #4 SidebarSearch.fields retention or removal is decided
- [ ] #5 The maxHitsPerSession cap-note behavior is decided
<!-- AC:END -->

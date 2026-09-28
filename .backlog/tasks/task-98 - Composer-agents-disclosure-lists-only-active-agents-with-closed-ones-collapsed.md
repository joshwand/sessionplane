---
id: TASK-98
title: >-
  Composer agents disclosure lists only active agents, with closed ones
  collapsed
status: To Do
assignee: []
created_date: '2026-09-28 17:45'
labels:
  - bug
  - webview
dependencies: []
ordinal: 206152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In an idle session the composer chip 'Agents · N active in this session' counts only running tasks, but expanding it lists every subagent the session ever ran (ComposerWorkSummary.tsx sessionAgents(), ~lines 62-69, has no state filter; the label uses summary.activeTaskCount). Observed on session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: '2 active' expanded to ~25 mostly-closed rows. Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): show active agents plus any that settle while the disclosure is open; put the rest behind a 'show N closed' control.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Expanded list shows running agents and ones that settled while the disclosure was open this UI session
- [ ] #2 Other closed agents are hidden behind a 'show N closed' control that expands them
- [ ] #3 Chip count and visible active rows agree
- [ ] #4 Webview tests cover active-only, settled-while-open, and show-closed expansion
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

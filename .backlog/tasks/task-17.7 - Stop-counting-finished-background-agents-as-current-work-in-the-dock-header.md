---
id: TASK-17.7
title: Stop counting finished background agents as current work in the dock header
status: To Do
assignee: []
created_date: '2026-11-28T08:56:09Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: bug
ordinal: 291152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With task-tree inspection on by default (TASK-17.6), the background-work dock header reads "1 agent · 0 jobs · quiet" after the only background subagent has exited. selectBackgroundWork in packages/webview/src/work-projection.ts keeps every background subagent and tool run regardless of state, and BackgroundWorkDock.tsx shows agents.length as the header count and keeps the dock visible while it is non-zero. The status word changes to quiet, but the count reads as live work, so users think an agent is still running. Dock spec: _memory/knowledgeBase/designs/m3-detached-work.md section 10.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With only finished background agents, the collapsed dock header does not present them as a current agent count
- [ ] #2 Running background agents are still counted in the header, and finished ones remain inspectable per the chosen design
- [ ] #3 Composer chip counts and job counts are unchanged
- [ ] #4 Webview tests cover running-only, finished-only, and mixed background agents
- [ ] #5 Design doc section 10 describes the resulting header behavior
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

---
id: TASK-146
title: >-
  Session picker: show the model on the CLI-auth row and test the creation path
  records the pick
status: To Do
assignee: []
created_date: '2026-11-21 22:41'
labels:
  - enhancement
dependencies: []
priority: low
type: task
ordinal: 270152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up to TASK-31.5 (agent/profile picker, merged as 70d303a). Two gaps: (AC3) the CLI existing-auth row in pickAgentAndProfile (packages/extension/src/agent-profile-picker.ts) shows only its authentication description, not the model the choice would run on, unlike configured-profile rows; (AC6) createSession is a closure inside activate() in extension.ts, so no test proves that an explicitly picked profile is recorded via sessionProfiles.set and re-resolved after a restart; existing tests (session-profiles-restart, agent-profile-picker) cover the store primitives and the picker only. Fix needs an exported seam for the creation path.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Every selectable picker row, including the CLI existing-auth row, shows the model the choice would run on
- [ ] #2 A test drives the real session-creation path with an explicit profile pick and asserts the pick is recorded and re-resolved after a simulated restart
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

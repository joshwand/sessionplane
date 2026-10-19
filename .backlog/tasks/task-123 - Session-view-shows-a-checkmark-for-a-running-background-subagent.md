---
id: TASK-123
title: Session view shows a checkmark for a running background subagent
status: To Do
assignee: []
created_date: '2026-10-19 19:34'
labels:
  - bug
  - webview
dependencies: []
type: bug
ordinal: 239152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the Claude session view, a subagent launched in the background shows the succeeded checkmark while it is still running. The Agent tool call returns an immediate 'Async agent launched successfully' tool_result, and packages/transcript/src/reduce.ts (tool_result handler) sets the subagent item status to ok. SubagentView in packages/webview/src/blocks.tsx renders StatusMark from item.status, although it already looks up the live task row (task.state === 'running', the same daemon TaskSummary source the sidebar uses) for the elapsed chip and stop/follow controls.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A subagent whose task row is running shows the running spinner and running class in the session view, even when its Agent tool_result has arrived
- [ ] #2 A subagent whose task row is terminal, or which has no task row, still shows its tool_result status (ok or error)
- [ ] #3 error status is never masked by the running state
- [ ] #4 Codex subagent rendering is unchanged
- [ ] #5 Webview tests cover running, closed, and no-task-row cases
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

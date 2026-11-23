---
id: TASK-123
title: Session view shows a checkmark for a running background subagent
status: Done
assignee:
  - '@claude'
created_date: '2026-10-19 19:34'
updated_date: '2026-11-21 02:09'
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
- [x] #1 A subagent whose task row is running shows the running spinner and running class in the session view, even when its Agent tool_result has arrived
- [x] #2 A subagent whose task row is terminal, or which has no task row, still shows its tool_result status (ok or error)
- [x] #3 error status is never masked by the running state
- [x] #4 Codex subagent rendering is unchanged
- [x] #5 Webview tests cover running, closed, and no-task-row cases
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[64135f35-eeab-422a-9a62-478e2f3279b5] SubagentView (blocks.tsx) derives status: error stays error; running task row (Codex: item pending, unchanged) gives pending; else item.status. Used for StatusMark and subagent-<status> class. 4 tests added in delegation.test.tsx (running, terminal, no row, error+running); the running test fails with the fix removed. Webview suite 1026 pass, webview build (tsc --noEmit + vite) ok. Docs: systemArchitecture.md and designs likely need no update (display-only derivation, no ownership/data-flow change); orchestrator to confirm. DoD items left unchecked for review.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 1172ba2 on main. Docs: no update needed; neither systemArchitecture.md nor any design in _memory/knowledgeBase/designs describes subagent status-mark rendering.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-19 19:35
---
executor: claude; session: 64135f35-eeab-422a-9a62-478e2f3279b5; starting: derive effective status in SubagentView from running task row (branch worktree-agent-a50557f4bf3cbd2b3)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
SubagentView derives its status from the live task row, so a running background subagent shows the running spinner instead of the tool_result checkmark; error is never masked; Codex unchanged. Merged as 1172ba2; 4 delegation tests (running test fails without the fix), webview suite 1026 pass, build ok.
<!-- SECTION:FINAL_SUMMARY:END -->

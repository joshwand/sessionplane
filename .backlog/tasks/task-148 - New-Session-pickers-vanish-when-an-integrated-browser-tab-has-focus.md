---
id: TASK-148
title: New Session pickers vanish when an integrated browser tab has focus
status: To Do
assignee: []
created_date: '2026-11-23 01:54'
labels:
  - extension
  - bug
dependencies: []
type: bug
ordinal: 271152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With a VS Code integrated browser tab focused, running "vsagent: New Session" from the command palette does nothing visible: the harness picker never appears. Every quick pick in the new-session flow (workspace folder, recent project, worktree location, agent/harness, provider profile) is opened without `ignoreFocusOut`, and a dismissed pick returns undefined, which the flow treats as a silent cancel. Suspected cause: after the command palette closes, focus returns to the browser view, which blurs and hides the next quick pick immediately. Not yet reproduced under instrumentation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With an integrated browser tab focused, vsagent: New Session shows the harness picker and can start a session
- [ ] #2 All quick picks and input boxes in the new-session flow (New Session, New Session with Provider, New Session in Another Workspace, New Session in Project) stay open when focus moves away
- [ ] #3 Unit tests assert the pickers are opened with ignoreFocusOut
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

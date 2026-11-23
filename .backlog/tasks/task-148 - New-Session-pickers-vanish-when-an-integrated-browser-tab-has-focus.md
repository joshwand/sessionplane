---
id: TASK-148
title: New Session pickers vanish when an integrated browser tab has focus
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-23 01:54'
updated_date: '2026-11-23 01:56'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9a1a7ce9-1632-44f1-9337-3ad8dcb39c7b / subagent worktree-agent-a322769bc1e1a93e6] Commit c7ed03e on branch worktree-agent-a322769bc1e1a93e6: ignoreFocusOut:true added at call sites for the agent picker (agent-profile-picker.ts), worktree location picker (worktree-picker.ts), multi-root folder pick and recent-project pick (extension.ts). Tests added in new-session-commands, workspace-session-cwd, worktree-picker; 56 tests in the 4 related files pass; tsc --noEmit clean; full extension suite 562/568 with 6 failures from missing dist/webview build in the fresh worktree (packaging, sidebar-view). pickSessionCwd (not exported) has no direct test. Input boxes already set ignoreFocusOut. Root cause hypothesis not verified in a live VS Code. No architecture/design update needed (option flag only).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-23 01:56
---
executor: claude
session: 9a1a7ce9-1632-44f1-9337-3ad8dcb39c7b (parent); subagent worktree-agent-a322769bc1e1a93e6
starting: add ignoreFocusOut to new-session quick picks
---
<!-- COMMENTS:END -->

---
id: TASK-59.2
title: >-
  Put runner, model, auth, context, and permission mode on the sidebar row
  tooltip
status: To Do
assignee: []
created_date: '2026-09-05 04:40'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 71000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sessionRowTooltip (packages/webview/src/sidebar/model.ts around line 485) emits title, status and time, branch, worktree, trailing facts, activity, error detail, project path, and session id. Session already carries provider, model, contextUsage, permissionMode, and activeProfileId, none of which reach the tooltip. Auth is the profile driving the session, or the local CLI credentials when no profile is set. Add these as tooltip lines, omitted when unknown, in the same one-fact-per-line style the function already uses.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tooltip names the runner or provider driving the session
- [ ] #2 Tooltip names the model when known
- [ ] #3 Tooltip names the auth in use: the provider profile driving the session, or the local CLI credentials when none is set
- [ ] #4 Tooltip reports context usage
- [ ] #5 Tooltip reports permission mode when known
- [ ] #6 Lines with no value behind them are omitted rather than drawn empty
- [ ] #7 Unit tests in packages/webview cover each new tooltip line, present and absent
<!-- AC:END -->

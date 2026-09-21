---
id: TASK-86
title: token usage display for non-active sessions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-20 21:49'
updated_date: '2026-09-21 17:02'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sidebar needs to show token usage for each session (ux tbd!), but most importantly for sessions that dont have an active runner, like resuming after a while, the session window doesn't show the context size anywhere. i have no way of knowing the token/cost impact of resuming a session. this figure should be displayed regardless of session status.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Session sidebar metadata displays Context plus the last known token count, or an explicit unavailable state, for active and closed sessions.
- [ ] #2 Opening a closed session restores available composer session settings and readouts without starting a runner; missing facts are not fabricated.
- [ ] #3 Known context and composer metadata survive session close and daemon restart where recoverable from provider history or vsagent persistence.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Approved UX: compact Context 42k on sidebar metadata; rehydrate available composer settings/readouts when viewing closed sessions.
2. Delegate closed-session metadata recovery and persistence to a daemon worktree; independently delegate sidebar/composer presentation to a webview worktree.
3. Review and integrate each branch, independently build/test, and reconcile canonical architecture/design documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860] Initial inspection: session header already renders contextUsage regardless of status; sidebar currently exposes context in tooltip only. Claude store derives bounded-tail usage; Codex catalog does not project context usage. Sidebar UX is explicitly TBD in task; awaiting confirmation of compact metadata count before implementation.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-21 16:59
---
executor: codex
session: 01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860
starting: Inspect cold-session context recovery and sidebar presentation; define implementation scope.
---

created: 2026-09-21 17:02
---
executor: codex
session: 01a0c4e7-d094-71b2-b9d4-a2a6fc3e7860
User approved sidebar placement and added full composer rehydration when viewing closed sessions.
---
<!-- COMMENTS:END -->

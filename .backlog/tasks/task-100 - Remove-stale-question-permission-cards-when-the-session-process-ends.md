---
id: TASK-100
title: Remove stale question/permission cards when the session process ends
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 17:45'
updated_date: '2026-09-28 18:35'
labels:
  - bug
  - webview
dependencies: []
ordinal: 208152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
An AskUserQuestion card stayed rendered as 'BLOCKING Waiting on you' after session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 errored (error_during_execution in ~/.vsagent/daemon.log). The daemon drops pending permissions on error/exit (server.ts ~4150) and broadcasts permission.resolved, but webview App.tsx (~687, 704) only adds on 'permission' and removes on 'permissionResolved', with no reconciliation on (re)subscribe, so a missed broadcast leaves the card forever. Submit was also disabled with no explanation because an off-screen question was unanswered (permissions.tsx ~143/210). Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): remove the card when the session is idle/exited/errored.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Webview pending-permission state is replaced from the daemon's authoritative list on subscribe/reconnect, not only appended
- [ ] #2 Cards for a session whose status is idle, exited, or errored are removed
- [ ] #3 When Submit is disabled, the card indicates which questions still need an answer
- [ ] #4 Tests cover reconnect resync, removal on session end, and the unanswered-question indicator
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Read App.tsx permission handling and permissions.tsx card component and daemon server.ts subscribe/broadcast.
2. Find where webview tracks session status (idle/exited/errored) to gate card removal.
3. Change subscribe/reconnect handling to replace pending permissions from daemon list rather than only append/remove.
4. Remove cards for sessions whose status is idle/exited/errored.
5. Add unanswered-question indicator when Submit is disabled in permissions.tsx.
6. Add/extend webview tests for reconnect resync, removal on session end, unanswered-question indicator.
7. Run narrow vitest, then full webview+daemon suites and typecheck once.
8. Report on _memory design/architecture doc coverage (no direct edits per brief).
9. Commit at verified checkpoints.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d0516402-3756-4f0b-8e49-57b1e704c6f1 / claude-implementer subagent] Verified checkpoint committed (758fbe8): sessions.subscribe RPC now returns pendingPermissions (protocol/rpc.ts, daemon/server.ts); webview App.tsx replaces permissions state from it on every 'snapshot' and clears all cards when session status is idle/done/error (on both 'snapshot' and 'session' messages, via isPermissionTerminalStatus helper); extension chat-panel.ts forwards pendingPermissions to the webview. permissions.tsx AskUserQuestion card shows 'Still needs an answer: ...' listing unanswered question headers while Submit is disabled. Added/updated tests: permission-cards-app.test.tsx (reconnect resync replaces not appends; card dropped on session status error), permissions.test.tsx (unanswered hint shown/hidden). All new/touched tests pass narrowly. Still to do: run full webview/daemon/extension suites and typecheck once, check protocol package tests for the rpc.ts type change, review _memory design docs for permission-card coverage.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Adversarial review (Sonnet) found one defect: snapshot without pendingPermissions (older daemon) wiped live cards; fixed in 5d7347e with a test. Merged to main as 938d581. Orchestrator reran permission-cards-app + permissions tests (14/14), webview build, and protocol/daemon/extension builds (clean). Live VS Code check pending. Worktree still locked by the implementing agent's process; remove later.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Docs: updated _memory/basicTruths/systemArchitecture.md (runner abstraction / composer interruption / recursive tasks paragraphs). No design file covers this behavior; no design update needed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 17:46
---
executor: claude
session: d0516402-3756-4f0b-8e49-57b1e704c6f1 (subagent claude-implementer)
starting: reviewing App.tsx/permissions.tsx and daemon server.ts to reconcile pending-permission state on subscribe and remove cards on session end
---
<!-- COMMENTS:END -->

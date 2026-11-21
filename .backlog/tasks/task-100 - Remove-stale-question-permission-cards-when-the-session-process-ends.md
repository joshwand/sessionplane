---
id: TASK-100
title: Remove stale question/permission cards when the session process ends
status: Done
assignee:
  - '@claude'
created_date: '2026-09-28 17:45'
updated_date: '2026-11-21 07:53'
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
- [x] #1 Webview pending-permission state is replaced from the daemon's authoritative list on subscribe/reconnect, not only appended
- [x] #2 Cards for a session whose status is idle, exited, or errored are removed
- [x] #3 When Submit is disabled, the card indicates which questions still need an answer
- [x] #4 Tests cover reconnect resync, removal on session end, and the unanswered-question indicator
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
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

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 938d581 on main. Owner confirmed it works in VS Code; ACs ticked. Docs: systemArchitecture.md updated at merge; no design file covers this.

[d0516402-3756-4f0b-8e49-57b1e704c6f1 / claude-implementer subagent] Full verification: webview suite 48 files / 910 tests passed; extension suite 36 files / 431 tests passed (after 'pnpm --filter vsagent build'); daemon suite 98 files / 1075 tests passed, 2 skipped (after 'pnpm --filter @vsagent/daemon build') - the initial 27 daemon failures and the extension packaging/sidebar-view failures were all missing-dist-build artifacts (job-supervisor real-subprocess tests need the built daemon binary; packaging/sidebar-view tests check packages/extension/dist), confirmed unrelated to this change by rebuilding and rerunning those exact files, which then passed. Typecheck clean via tsc -b for protocol, daemon, extension; webview typechecks as part of its vite build. No design doc in _memory/knowledgeBase/designs/ covers webview-side permission-card lifecycle (append/replace/clear-on-terminal-status); agent-lifecycle.md and systemArchitecture.md describe the daemon-side permission.request/resolved plumbing only. Recommend a short addition to systemArchitecture.md's runner-abstraction paragraph (or a new note near it) describing that sessions.subscribe now returns the daemon's authoritative pendingPermissions set and that the webview treats a snapshot as a full replace, plus clearing all cards once session status is idle/done/error. Left unedited per brief (no _memory edits from a worktree); orchestrator should apply on main. Commits on branch worktree-agent-a44a09f63519a67d1: 758fbe8 (implementation) and c6bb65c (this note).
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
sessions.subscribe returns pendingPermissions and the webview replaces its permission cards from it on every snapshot; cards clear when the session goes idle, done or error; a disabled Submit lists the unanswered questions. Review fix 5d7347e keeps live cards when an older daemon omits the list. Merged as 938d581; permission-cards tests 14/14, builds clean. Confirmed by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->

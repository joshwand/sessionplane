---
id: TASK-10
title: B36 Add per-session read and unread status
status: Done
assignee:
  - '@claude'
created_date: '2026-08-24 06:04'
updated_date: '2026-11-21 02:15'
labels:
  - later
  - sessions
  - sidebar
dependencies: []
type: enhancement
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Track read/unread state per session in vsagent-owned state. Keep this concern separate from archive state and session filtering.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each session has a vsagent-owned read/unread state
- [x] #2 New relevant activity marks a session unread
- [x] #3 Opening or explicitly acknowledging a session marks it read
- [x] #4 Archive and filtering behavior do not implicitly redefine read state
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Design: _memory/knowledgeBase/designs/session-read-state.md
1. protocol + daemon: Session.unread, sessions.markRead, persisted read-state store with seed, unread computation, pruning, tests
2. extension: chat panel visible -> markRead (debounced), sidebar mark read/unread/all-read message routing
3. webview/session-view: unread dot + title weight, row menu actions, mark-all-read in overflow and project group, unread count in project rollup
4. Integrate, run full suite, reconcile architecture and design docs
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f825ba50-e6f0-4ec0-bb39-4f8388f04c89 / agent-aafef9e5591c9a29c] Increment 1 (protocol + daemon) on branch worktree-agent-aafef9e5591c9a29c: 0110d2d adds Session.unread, sessions.markRead, daemon read-state store (read-state.json), unread stamped in decorate(), prune on full sessions.list. c22f247 + 46457e4: pruning skips providers whose listing failed, via SessionService.listSessionsWithCompleteness returning {sessions, incompleteProviders} per call (records carry provider). Orchestrator verification: full daemon suite at 46457e4 fails 3 waiting-clock tests deterministically (regression, being fixed); not merged yet.

[f825ba50-e6f0-4ec0-bb39-4f8388f04c89] Increment 1 merged to main as 24d0152 (branch tip 1a2e27a). 1a2e27a fixed a waiting-clock regression: completeness is now reported via SessionService.listSessions(projectPath, reportIncomplete) callback, Codex assumed incomplete unless reported complete. Orchestrator verification at 1a2e27a: full daemon suite 1276 passed, 5 skipped; on merged main daemon tsc clean and 21 read-state/waiting-clock tests pass. Increment 2 (extension: setRead sidebar message, chat-panel visible+focused markRead) delegated.

[f825ba50-e6f0-4ec0-bb39-4f8388f04c89 / agent-a35fb85aa1a3a345a] Increment 2 (extension host), commit f2fbdbd, merged to main: sidebar-to-host message setRead { sessionIds, read } in session-view; sidebar-view forwards to markSessionsRead in extension.ts (sessions.markRead, logs and warns on error). ChatPanels keeps latest session per open panel and marks it read through a 500 ms per-panel debounce only when the panel is visible, the window focused and unread === true; re-evaluated on session updates, subscribe snapshot, panel view-state and window-state changes; absent unread ignored. No read state in the extension. Orchestrator verification on branch: extension 673 passed, session-view 75 passed. Not exercised in a real VS Code window yet. Increment 3 (webview) next.

[f825ba50-e6f0-4ec0-bb39-4f8388f04c89 / agent-a27c7b2dc4591370d] Increment 3 (webview) on branch worktree-agent-a27c7b2dc4591370d, commit 251e8f7, NOT merged: unread dot (.sidebar-unread-dot, --va-unread-dot) and weight-600 title with "Unread" in accessible name; row Mark read/unread hover toggle; project header unread count (non-archived) and Mark all read button; toolbar Mark all read; all post setRead, nothing when unread undefined. Orchestrator verification: webview 1085 passed. Deviation awaiting user decision: actions are inline buttons, not native webview/context or overflow menu entries (brief wrongly excluded extension changes). Options put to user: both, native only, inline only. Visual check in real VS Code window pending.

[f825ba50-e6f0-4ec0-bb39-4f8388f04c89] Increment 3 (251e8f7) merged as 3478eb8 after user chose to keep inline controls AND add native menus. Increment 4 (agent-aff7d6ce2e8c6084b, b5a4145) merged as 677fa62: row menu Mark Read/Unread via vsagentReadState context key; group menu Mark All Read (vsagent.markProjectSessionsRead, gated by vsagentHasUnread); overflow Mark All Read (vsagent.markAllSessionsRead, gated by vsagent.hasUnread set by SidebarViewProvider); all through markSessionsRead. Orchestrator verification on main 677fa62: pnpm -r build ok; pnpm -r test daemon 1293 passed/5 skipped, extension 680, protocol 66, session-view 75, transcript 241, webview 1086, 0 failed. Docs: systemArchitecture.md (Session read state paragraph) and designs/session-read-state.md updated. Remaining: user visual/interactive acceptance in a real VS Code window before checking ACs.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 677fa62 on main. Owner confirmed it works in a real VS Code window; ACs ticked. Docs reconciled at merge (systemArchitecture.md, session-read-state.md).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-11 18:16
---
executor: claude
session: f825ba50-e6f0-4ec0-bb39-4f8388f04c89
starting: design approved by user (daemon-owned state, attention-only unread, all-read seed, dot+menus+mark-all+rollup); delegating in three briefs
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Per-session read/unread state: daemon read-state store with sessions.markRead, extension marks visible chat panels read (debounced), sidebar unread dot, bold title, per-row, group and overflow Mark read/unread actions (inline and native menus). Merged through 677fa62; full build and all package tests green on main. Confirmed working by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->

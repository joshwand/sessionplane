---
id: TASK-117
title: >-
  Keep a Claude runner answerable after an error result when its process keeps
  running
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 05:27'
updated_date: '2026-11-21 02:26'
labels:
  - bug
  - daemon
dependencies: []
priority: high
ordinal: 226152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A Claude CLI `result` with subtype error_during_execution (not preceded by a vsagent interrupt) makes ClaudeSdkRunner (packages/daemon/src/runners/claude-sdk.ts, result case) report status 'error', but its consume loop and the CLI keep running. server.ts onStatus treats 'error' like a dead runner: it deletes the runner from this.runners, drops runnerContext/runnerState, and calls dropPendingPermissions. The epoch is unchanged, so isLive() still passes for later events. When the still-running CLI then calls canUseTool, onPermissionRequest records and broadcasts the request (and sessions.subscribe replays it), but permissions.respond fails with "no pending permission <id> on session <id>" because this.runners has no runner. The user sees a question card that cannot be answered or dismissed until PERMISSION_TIMEOUT_MS (10 min) auto-denies it.

Observed 2026-10-04: session 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 logged a runner error at 05:12:57Z ([ede_diagnostic] result_type=user stop_reason=tool_use, error_during_execution), then the CLI emitted AskUserQuestion at 05:13:35Z; every answer failed. Session d6a6ef7f-7716-4dfa-a957-8c5459a1b756 hit the same error at 05:05:35Z.

Related: TASK-100 (webview stale-card clearing), TASK-102 (suppress the error after vsagent's own interrupt).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A runner that reports 'error' from a result message and then emits further activity (permission request, status change, or messages) can still be driven: permissions.respond, sessions.send and interrupt reach it
- [x] #2 A permission request raised after such an error can be answered from the chat panel and the toast, and resolves the CLI's canUseTool
- [x] #3 A runner whose consume loop has actually ended (loop throw or exit) is still detached and its pending permissions dropped, as today
- [x] #4 The session's error detail is still shown to the user for the error result
- [x] #5 Tests cover: error result followed by a permission request that is then answered; error result followed by a normal turn; consume-loop failure still detaching
- [x] #6 A permission card already open when a recoverable error arrives stays visible and answerable in the chat panel; cards still clear when the daemon resolves or drops the request (runner exit or fatal error)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c349758a-9240-4e9e-a883-812a939e7108 / agent a3c5d696] Fix: Runner.onStatus gains a 4th arg recoverable (true only for ClaudeSdkRunner error results; consume-loop catch stays unflagged). server.ts onStatus keeps statusDetail, runnerStatusSince, interruptSend rejection and the error broadcast for any error, but detaches (runners/runnerContext/runnerState/runnerFresh delete, dropPendingPermissions) only on exited or non-recoverable error. handleQuotaFailure returns before that block, so quota fallback is unchanged. Chosen over re-registering a detached runner because the runner never died. Codex error paths are not the same mechanism and pass no flag; unchanged. Tests: runner-rpc (3 new), claude-sdk-errors (2 new). Full daemon suite: 27 failures in job-supervisor, built-job-lifecycle, jobs-rpc, managed-jobs-rpc, daemon-singleton; managed-jobs-rpc fails identically on baseline source; others not individually baselined.

[c349758a-9240-4e9e-a883-812a939e7108 / agent a3c5d696] Correction: the earlier note calling the 27 daemon-suite failures pre-existing is wrong. They came from a missing packages/daemon/dist (no build in the worktree). After pnpm --filter @vsagent/daemon build, full daemon suite is 1116 passed, 1 failed (built-job-lifecycle 'keeps a supervisor-owned ticking job alive across a built daemon restart'; main shows the same single failure per coordinator). Review round: (1) ClaudeSdkRunner tracks errorRecoverable so a fatal error after a recoverable one still reaches onStatus and detaches; (2) profiles.set and sessions.command accept an errored runner; (3) completionTargetUnavailable treats error as deliverable and a recoverable error requests job completion delivery (no test: none cheap); (4) a recoverable error releases a staged interrupt-and-send; (5) test that the next turn clears error status and detail. tsc --noEmit clean.

[c349758a-9240-4e9e-a883-812a939e7108] Orchestrator: merged to main (no-ff) after Sonnet review round (zombie-runner escalation, idle-only gates, interrupt-send release). On merged main: daemon tsc clean; runner-rpc/claude-sdk-errors/profile-set-rpc 59/59; full daemon suite 1123 passed, 0 failed, 5 skipped. Branch-only full-suite failures (job/subprocess tests) passed 44/44 when rerun in isolation; main showed similar timing flakes. Docs: systemArchitecture.md Runner abstraction paragraph and designs/agent-lifecycle.md Runner row updated (7133494). AC2 verified at RPC level only (permissions.respond after recoverable error); not exercised in the real app or the toast. Known gap: if an error result arrives while a permission is already pending, the webview drops cards on status 'error' (isPermissionTerminalStatus) although the request is still answerable. Codex follow-up: TASK-119.

[c349758a-9240-4e9e-a883-812a939e7108] Orchestrator: AC6 merged to main (no-ff). On merged main: webview tsc clean, webview suite 970/970, extension suite 473/473 (the 6 extension failures in the agent's worktree came from its unbuilt dist/webview). systemArchitecture.md Runner abstraction paragraph updated for card handling on error. Remaining: AC2 needs a real-app check after the daemon and extension are rebuilt and restarted; deferred by the user because of ongoing work.

[c349758a-9240-4e9e-a883-812a939e7108 / agent ac54a5c344bfe13ce] AC6 implemented in commit a514186 on branch worktree-agent-ac54a5c344bfe13ce (not merged, AC not ticked). Change in packages/webview/src/App.tsx: isPermissionTerminalStatus is now idle/done only, so the session-update handler no longer clears cards on error. Snapshot handler trusts message.pendingPermissions whenever present (even with status error); when absent (older daemon) it still clears for idle/done/error. Cards then clear only via permissionResolved (daemon dropPendingPermissions on exit/fatal error). Extension side checked: chat-panel.ts routeSessionUpdate only deletes the resumed entry on error/done (no card clearing, kept); permission-notification.ts has no status-based clearing; no change. Tests in packages/webview/test/permission-cards-app.test.tsx: idle/done clear, card survives session error then clears on permissionResolved, card survives error snapshot listing it, error snapshot with empty list or older daemon clears. Webview 970/970, tsc clean. Extension: 452 pass, 6 fail only because dist/webview was not built in the worktree (packaging, sidebar-view dist checks); extension tsc clean.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed eeffdc4 and 1bf3877 on main. Owner confirmed AC2 (answering a permission request after an error from the chat panel and toast) in the real app; ticked.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:28
---
executor: claude
session: c349758a-9240-4e9e-a883-812a939e7108
starting: fix runner detach on recoverable error result
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
A Claude runner whose process keeps running after an error result stays attached and answerable, including pending permission requests from the chat panel and toast. Daemon fix eeffdc4, webview 1bf3877 (verification 5fb0463); full daemon suite 1123 pass; docs updated. Real-app check of permission answering confirmed by the owner.
<!-- SECTION:FINAL_SUMMARY:END -->

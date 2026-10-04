---
id: TASK-117
title: >-
  Keep a Claude runner answerable after an error result when its process keeps
  running
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-04 05:27'
updated_date: '2026-10-04 05:28'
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
- [ ] #1 A runner that reports 'error' from a result message and then emits further activity (permission request, status change, or messages) can still be driven: permissions.respond, sessions.send and interrupt reach it
- [ ] #2 A permission request raised after such an error can be answered from the chat panel and the toast, and resolves the CLI's canUseTool
- [ ] #3 A runner whose consume loop has actually ended (loop throw or exit) is still detached and its pending permissions dropped, as today
- [ ] #4 The session's error detail is still shown to the user for the error result
- [ ] #5 Tests cover: error result followed by a permission request that is then answered; error result followed by a normal turn; consume-loop failure still detaching
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:28
---
executor: claude
session: c349758a-9240-4e9e-a883-812a939e7108
starting: fix runner detach on recoverable error result
---
<!-- COMMENTS:END -->

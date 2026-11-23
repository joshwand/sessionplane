---
id: TASK-93
title: >-
  Chat panel stops updating during back-to-back turns and interrupt-and-send
  stays on Sending
type: bug
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-27 05:23'
updated_date: '2026-11-11 18:22'
labels:
  - lifecycle
dependencies:
  - TASK-96.1
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
ordinal: 195152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed on 2026-09-26: a Claude session driven by background-agent completion notifications ran many consecutive turns. The open chat panel stopped showing new items after one assistant message, while the session kept working and its transcript on disk kept growing. The user used Interrupt and send; the composer showed Sending... indefinitely with no feedback. Restarting the daemon did not recover the panel; closing and reopening the chat did, and showed all the missing turns from disk, with the queued message delivered. Cause unknown: candidates include the SessionFeed/panel live subscription stalling, and the interruptAndSend path (see TASK-36 and the composer interruption section of systemArchitecture.md) waiting for an idle event that back-to-back turns never produce.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Root cause of the panel no longer showing new items is identified and recorded in the task
- [ ] #2 An open panel keeps showing new items while a session runs consecutive turns without user input
- [x] #3 Interrupt and send either delivers promptly or shows the user what it is waiting on; it never sits on Sending with no feedback
- [x] #4 A regression test reproduces the failure before the fix
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] New evidence from the user: in another VS Code window the stuck Interrupt and send eventually surfaced "Could not send the message: rpc timeout: sessions.interruptAndSend". The extension RPC client timed out waiting for the daemon response, so the daemon did not resolve the call within the client timeout. Check whether the wait for interruption plus idle can outlast the client timeout during back-to-back turns, and whether a timed-out replacement stays staged in the daemon and is later sent as a duplicate. The first investigation agent was stopped by the user before reporting; no findings recorded from it.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Root cause (b) fixed: sessions.interruptAndSend in packages/daemon/src/server.ts (around line 2415) waited on runner.interrupt() resolving AND the runner reaching idle status (releaseInterruptSend, around line 4271) with no timeout of its own. The extension client (packages/extension/src/daemon-client.ts, RPC_TIMEOUT_MS=30000) times out after 30 seconds regardless. During back-to-back turns this handshake can hang indefinitely. Reproduced in packages/daemon/test/interrupt-send-timeout.test.ts with a runner whose interrupt() never resolves: pre-fix the RPC hung with no daemon-side bound. The daemon interruptSends map entry stayed live so a later idle event would still call runner.send() and deliver the staged replacement as an unrequested duplicate, matching the transcript timeline where the queued status message appears to have been delivered after a client-side timeout. Fix: added INTERRUPT_SEND_TIMEOUT_MS=20000 (under the client 30s) in server.ts. On firing it rejects with a named error and deletes the pending entry so no later idle event can deliver it. Committed as 732d902.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Root cause (a) not conclusively found: daemon.log only retains the current file plus one rotated file, about 1 minute apart, so the actual incident window (transcript activity 2026-09-27 02:21 to 04:08 UTC) has no daemon-log coverage; it was already overwritten by the time of investigation. Code review of packages/daemon/src/feed.ts (SessionFeed.drain and drainOnce) and packages/transcript/src/watch.ts (watchPath) found no obvious permanent-stall mechanism: fs.watch failures are caught, and a 5 second poll backstops mtime and size changes independent of fs.watch; JsonlTailReader detects inode rotation and truncation and resets. Closing and reopening the panel recovering it is consistent with a fresh feed or reader discarding whatever bad state the live one was in, but the exact state could not be pinned down without log coverage of the stall window. Recommend longer daemon-log retention or session-scoped debug logging around SessionFeed drain and watch lifecycle so a future occurrence is diagnosable.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] TASK-94 evidence, not fixed here, out of scope for TASK-93: ClaudeSdkRunner.interrupt() in packages/daemon/src/runners/claude-sdk.ts around lines 621 to 623 calls queryHandle.interrupt(), which aborts the SDK current turn wholesale. There is no path that interrupts only the foreground stream while leaving an in-flight Task-tool background subagent running; the whole turn, including delegated tool calls, goes down together. This looks like the mechanism TASK-94 describes. Tests: packages/daemon test/interrupt-send-timeout.test.ts (new, 1 test) plus test/runner-rpc.test.ts (26) and test/codex-rpc.test.ts (4) all pass. tsc -b is clean for @vsagent/daemon.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Full workspace suite after the fix: pnpm -r test passes cleanly across all packages (protocol 64, session-view 73, transcript 213, webview 903, daemon 1061 passed plus 5 pre-existing skips, extension 431; 2745 passed total, 0 failed). Architecture note: systemArchitecture.md Composer interruption and queue paragraph still accurately describes the wait (interrupt plus idle); the fix only bounds that wait with a timeout and does not change the described behavior, so no architecture or design update is needed for this change. AC1 (root cause identified for a) is only partially met, evidence and recommendation recorded above; AC1 for b, AC3, and AC4 are met by the fix and regression test. Leaving status In Progress and ACs unchecked for the orchestrator to review and finalize.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Merged the bounded interruptAndSend wait to main; daemon suite 1061 passed. systemArchitecture.md composer interruption paragraph updated with the 20s bound. Still open: (a) panel stall root cause (logs rotated away); and the underlying reason interrupt plus idle never completed during back-to-back turns. Hypothesis, unverified: the CLI starts a new turn from a queued background-agent notification right after the interrupt, so the runner never reports the idle the replacement waits for. The bound turns that into a clear failure after 20s instead of a hang, but interrupt and send still would not deliver in that situation.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Part of TASK-96. Interrupt and send cause identified by code reading (design 5.2): with the turn idle and background tasks running, the status getter reports running, interrupt emits no idle event, so the wait never releases. Decisions: 6.3 (Claude sends once the interrupt is acknowledged), with 6.2 increment C (check raw turn state). The panel stall moves to TASK-96.4 (watchdog); this task keeps interrupt and send delivery.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, worktree agent-a5ef5eed89310e7c2] Implemented decisions 6.2 increment C and 6.3 A/B on branch task-93-interrupt-send-delivery. Runner interface (runner.ts) gained two optional capabilities: turnActive (raw turn state distinct from status, which claude-sdk.ts elevates to running while a background task is live) and sendsAfterInterruptAck (true only on ClaudeSdkRunner). sessions.interruptAndSend (server.ts) now reads turnActive instead of status for the idle-with-background-tasks short-circuit, falling back to status!=='idle' when a runner omits the field so untouched test fakes keep their old behavior (verified: interrupt-send-timeout.test.ts and runner-rpc.test.ts pass unmodified). When a turn is active, dispatch branches on sendsAfterInterruptAck: Claude sends immediately once interrupt() resolves (no wait for an idle event), Codex/any runner without the flag keeps waiting for idle under the same 20s bound, now with a message naming the turn ('...has not finished after interrupt') instead of a bare timeout. Delivery logic factored into deliverPendingReplacement, shared by both paths, so the timeout-then-delete-then-never-deliver-later guarantee (732d902) is unchanged for both.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, worktree agent-a5ef5eed89310e7c2] Tests: new packages/daemon/test/interrupt-send-turn-active.test.ts (4 tests, all passing) covers a Claude-like fake with turnActive=false/status='running' sending directly without interrupting or waiting; an active-turn send-after-ack path that never sees an idle status event; a hung interrupt still timing out (SHORT_TIMEOUT_MS) and never delivering later; a Codex-like fake without sendsAfterInterruptAck waiting for idle and getting the descriptive timeout message. Full daemon suite after the change: 1070 passed, 5 skipped (97 files passed, 2 skipped), tsc -b clean. Live check (design unknown 7.3, optional): ran a throwaway /tmp script against the installed @anthropic-ai/claude-agent-sdk (claude-haiku-4-5-20251001), two runs, not committed. Both showed the same result: after a turn's result message, calling query.interrupt() with no active turn does NOT hang or no-op -- it rejects after roughly 0.5s with 'Query closed before response received'. This confirms unknown 7.3's premise that interrupt() with no active turn is not simply a safe no-op, and validates the increment-C fix: interruptAndSend must skip calling interrupt() entirely when turnActive is false, which is exactly what the fix does now, rather than relying on the SDK to tolerate an interrupt call with nothing to interrupt.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, worktree agent-a5ef5eed89310e7c2] Documentation not updated here per worktree rule (memory edits belong in the main checkout). Proposed replacement text for both _memory/basicTruths/systemArchitecture.md's 'Composer interruption and queue' paragraph and _memory/knowledgeBase/designs/agent-lifecycle.md sections 5.2/6.2/6.3/7.3 is given verbatim in this session's final report to the orchestrator; not reproduced here to avoid duplicating the canonical doc location. Left status In Progress and ACs unchecked for the orchestrator to reconcile memory, merge the branch, and finalize.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, worktree agent-a5ef5eed89310e7c2] Correction on the earlier live-check note: the throwaway /tmp script used a plain string prompt (query({ prompt: 'Say the single word: pong', ... })), not the long-lived async-iterable prompt the daemon actually uses to drive a session. A string prompt's query closes once its result arrives, which is the more likely explanation for 'Query closed before response received' on the follow-up interrupt() call, rather than that being a general property of calling interrupt() with no active turn. The script does not answer design unknown 7.3 as previously claimed; that unknown remains open. The corresponding agent-lifecycle.md 7.3 text I proposed in my report to the orchestrator should not be applied; if the orchestrator has not yet edited memory, treat this correction as superseding that proposal.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, worktree agent-a5ef5eed89310e7c2] Addressed two review findings on top of commits a40efa7/35a541e/c914ec3, committed as 6c47aa6 on branch task-93-interrupt-send-delivery: (1) server.ts's new interruptAndSend direct-send branch (turnActive false) now checks quotaFailureInFlight and queues via a shared queueSendDuringSwitch helper (also used by sessions.send), instead of sending straight to a possibly-superseded runner mid quota/profile switch. (2) claude-sdk.ts's interrupt() now denies every pending permission (deny, interrupt: true, message 'the turn was interrupted') before/alongside the SDK interrupt, so setStatus('idle') is no longer silently overridden back to needs-input by the pending-permission guard. New/updated tests: interrupt-send-turn-active.test.ts gained a quota-switch-in-flight case; claude-sdk-permissions.test.ts gained an interrupt-denies-pending-permission case. pnpm --filter @vsagent/daemon test: 1072 passed, 5 skipped (up from 1070/5); tsc -b clean.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Merged to main (f7ee5cd): turnActive direct send, Claude send-after-interrupt-ack, Codex descriptive timeout, switch queueing on the direct path, interrupt denies pending permissions. Sonnet review found no defects; its two risks fixed in 6c47aa6. Orchestrator reran daemon suite on main: 1072 passed, 5 skipped. Memory updated: systemArchitecture.md composer interruption paragraph; agent-lifecycle.md 5.2 resolution, 6.2 and 6.3 status. Unknown 7.3 stays open (live script used a string prompt). Remaining: AC #1 and #2 (panel stall) moved to TASK-96.4; live check of interrupt and send with background agents running is pending in VS Code.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 05:38
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: diagnosing stalled panel and interrupt-and-send timeout
---

created: 2026-09-28 01:22
---
executor: claude | session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 | subagent: worktree agent-a5ef5eed89310e7c2 on branch task-93-interrupt-send-delivery | starting: implementing design decisions 6.2 increment C and 6.3 A/B for interruptAndSend delivery (Runner.turnActive and Runner.sendsAfterInterruptAck)
---
<!-- COMMENTS:END -->

---
id: TASK-102
title: Treat the CLI's error after a vsagent interrupt as a normal interrupt
status: Done
assignee:
  - '@claude'
created_date: '2026-09-28 17:55'
updated_date: '2026-11-21 02:13'
labels:
  - bug
  - daemon
dependencies: []
ordinal: 209152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When vsagent interrupts a Claude turn while a permission request is pending, ClaudeSdkRunner.interrupt() (packages/daemon/src/runners/claude-sdk.ts ~658) denies it with interrupt:true. The Claude CLI then aborts with reason 'permission-stop' and emits a result subtype error_during_execution with '[ede_diagnostic] result_type=user ... stop_reason=tool_use'. vsagent surfaces that as 'Session error', puts the session in error, and loses the in-flight action (observed session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05, daemon.log 2026-09-28T17:29:05Z and 17:32:25Z; the second matches the transcript's 'User rejected tool use' + '[Request interrupted by user for tool use]' records to the millisecond). Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): when that result follows vsagent's own interrupt, handle it as an ordinary interrupt. Whether later resumes of such a session still fail is unverified; the user chose to retry after the fix merges.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An error_during_execution result that arrives after vsagent's own interrupt (while a permission was pending) does not surface a session error and leaves the session idle
- [x] #2 Interrupt-and-send still delivers the queued message in that case
- [x] #3 error_during_execution results not preceded by a vsagent interrupt still surface as errors
- [x] #4 Tests cover the interrupt-with-pending-permission path and the unrelated-error path
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Read claude-sdk.ts interrupt/result handling, server.ts onStatus, TASK-93 interrupt-and-send path. 2. Add explicit runner-state flag set in interrupt() when permission was pending, cleared at next turn. 3. When error_during_execution arrives while flag set, treat as normal interrupt: no error, idle, queued message delivered. 4. Add tests for both paths. 5. Run narrow vitest then daemon full test+typecheck. 6. Check systemArchitecture.md wording.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d0516402-3756-4f0b-8e49-57b1e704c6f1 / subagent worktree-agent-a7aef7753fe367b08] Implemented: added private interruptedWithPendingPermission flag on ClaudeSdkRunner, set in interrupt() only when a permission was pending, cleared when it suppresses an error_during_execution result or at the next send(). In the 'result' case, when the flag is set and subtype is error_during_execution, structuredErrorOfResult is skipped so status resolves to idle instead of error; other error_during_execution results are unaffected. No server.ts change needed: Claude's sendsAfterInterruptAck path already delivers a staged interruptAndSend replacement synchronously right after interrupt() resolves, before the stale CLI result can arrive -- keeping the runner off the 'error' path just keeps it registered in this.runners for that delivery and anything sent afterward. Tests added to packages/daemon/test/claude-sdk-errors.test.ts (4 new, covering AC1-AC4: suppressed-as-interrupt, unrelated error still surfaces, flag consumed once, flag cleared at next turn). pnpm --filter @vsagent/daemon test: 1079 passed, 5 skipped, 0 failed. pnpm -r build (tsc -b, includes daemon typecheck): clean. Commit 4e8ec63 on branch worktree-agent-a7aef7753fe367b08. Did NOT edit _memory/ per brief instruction -- see final summary for the wording change systemArchitecture.md needs; not yet applied.

[d0516402-3756-4f0b-8e49-57b1e704c6f1 / subagent worktree-agent-a7aef7753fe367b08] Coordinator caught a real flaw: send() was clearing interruptedWithPendingPermission, but interrupt-and-send's sendsAfterInterruptAck path sends the replacement turn synchronously right after interrupt() resolves -- before the stale error_during_execution result arrives -- so the flag was already gone by the time that stale result landed during the replacement turn, and it surfaced as an error again (my prior test 4 enshrined exactly this bug). Fixed: the flag is now consumed by the next 'result' message the consume loop sees (any subtype), not by send(), since a turn cannot end without emitting exactly one result -- so the first result after interrupt() is provably the interrupted turn's own, even if a replacement turn was queued or already running by the time it arrives. Replaced the two flawed tests with: (1) interrupt w/ pending permission -> send() replacement -> stale error_during_execution arrives mid-replacement-turn -> no error, idle reached, replacement turn's own success result still processes normally; (2) a second, genuine error_during_execution on the replacement turn still surfaces as an error. Verified: pnpm --filter @vsagent/daemon exec tsc -b clean; claude-sdk-errors.test.ts 10/10 passed; claude-sdk-permissions + interrupt-send-turn-active + interrupt-send-timeout 17/17 passed; full daemon suite 1079 passed / 5 skipped / 0 failed. Commit 05061af on branch worktree-agent-a7aef7753fe367b08 (on top of 4e8ec63). _memory/ still untouched per brief; wording change for systemArchitecture.md/agent-lifecycle.md reported to coordinator, not yet applied on main.

[d0516402-3756-4f0b-8e49-57b1e704c6f1 / subagent worktree-agent-a7aef7753fe367b08] Coordinator review caught another real bug: on suppression the code still called setStatus('idle'), which is a no-op for a plain interrupt (already idle) but fires a bogus running->idle mid-turn when interrupt-and-send already has a replacement turn running (sendsAfterInterruptAck path) -- server.ts onStatus reacts to that transition (clears bufferedTurns, releases interruptSend, requests job completion delivery) and then the replacement's real completion gets deduped away by setStatus's own already-idle check. Fixed: when suppressAsInterrupt, skip setStatus entirely and leave status as interrupt() already left it (idle for a plain interrupt, running if a replacement turn is under way). Also clear interruptedWithPendingPermission in both the consume loop's normal-exit and catch paths so it cannot outlive a crashed/ended CLI. Strengthened tests: the interrupt-and-send test now interleaves a stream_event message_start for the replacement turn before the stale result and asserts the exact status array (running, idle, exited -- no idle in between, no error); the plain-interrupt test now simulates interrupt()'s own setStatus('idle') via a private-setStatus test helper (mirroring the existing private-flag-setter pattern in this file) before asserting the exact sequence too. Verified: pnpm --filter @vsagent/daemon exec tsc -b clean; claude-sdk-errors.test.ts 10/10; claude-sdk-permissions + interrupt-send-turn-active + interrupt-send-timeout 17/17; full daemon suite 1079 passed / 5 skipped / 0 failed. Commit c242e37 on branch worktree-agent-a7aef7753fe367b08 (on top of 05061af/178b9a8/4e8ec63/2d2ae58). _memory/ still untouched per brief.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Two review rounds: (1) flag cleared on send() let the stale result surface during interrupt-and-send; fixed by clearing on the next result. (2) suppression forced setStatus('idle') mid replacement turn, swallowing its real completion; fixed by leaving status alone, flag also cleared on loop exit/catch. Merged to main as 7ad295d. Orchestrator reran daemon build and claude-sdk-errors/permissions/interrupt-send tests (27/27). Not verified against a live CLI; user will retry session f5a5e4f3 after merge.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Docs: updated _memory/basicTruths/systemArchitecture.md (runner abstraction / composer interruption / recursive tasks paragraphs). No design file covers this behavior; no design update needed.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 7ad295d on main. ACs ticked on the strength of the merge-time tests (claude-sdk-errors, permissions, interrupt-send 27/27). Docs: systemArchitecture.md updated at merge, no design file covers this. Live CLI retry not confirmed; owner chose to close.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 17:56
---
executor: claude / session: d0516402-3756-4f0b-8e49-57b1e704c6f1 (subagent worktree-agent-a7aef7753fe367b08) / starting: add runner-state flag to distinguish vsagent-initiated interrupt from real error_during_execution errors
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
ClaudeSdkRunner remembers a vsagent interrupt with a permission pending and suppresses the resulting error_during_execution without touching status; unrelated errors still surface; interrupt-and-send still delivers. Merged as 7ad295d after two review rounds; 27/27 daemon tests. Not verified against a live CLI; closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->

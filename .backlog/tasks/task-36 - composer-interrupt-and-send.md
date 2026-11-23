---
id: TASK-36
title: 'composer: interrupt and send'
status: Done
assignee:
  - '@codex'
created_date: '2026-08-27 19:38'
updated_date: '2026-09-16 17:36'
labels:
  - composer
dependencies: []
type: enhancement
ordinal: 57000
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 when agent is working and user has entered text in composer, there is additional button added "interrupt and send"
- [x] #2 clicking interrupt and send interrupts turn and sends message
- [x] #3 if there is a queued message, current "send next" is replaced with "interrupt and send"
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add an interrupt-and-send action for a running composer draft and replace the queued-message release label/action.
2. Sequence interruption and message delivery safely, preserving attachments and recoverable messages on failure; retain ordinary queue and stop behavior.
3. Add focused regression coverage, independently review, run workspace build/tests, and merge the verified feature branch.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0ab39-6496-72f2-89db-d3beaa330292] Implementation agent /root/implement_task36 (codex), isolated at /private/tmp/vsagent-task-36 on feat/task-36-interrupt-send. Review identified Codex interrupt acknowledgement preceding actual turn completion; implementation is adding a coordinated interrupt-and-send RPC and preserving queue failure recovery. Focused regressions and independent verification pending.

[01a0ab39-6496-72f2-89db-d3beaa330292] Verified implementation checkpoints ed31b6d/1f435b8/3876813/60efd52; 63 focused queue/UI tests pass and webview typecheck passes. Independent review /root/review_task36 identified and implementation corrected queued action routing, duplicate-click lock across idle, and pending RPC cleanup. Separate /root/daemon_regressions is adding daemon/host tests in /private/tmp/vsagent-task-36-tests. Initial full suite was blocked by sandbox EPERM on local sockets/ps; rerun requires escalation.

[01a0ab39-6496-72f2-89db-d3beaa330292] Merged implementation and regression branch ancestry into main at a41fb8f. Independent validation: full workspace build passes, protocol 49/session-view 73/transcript 213/webview 857/extension 375 tests pass; daemon 937 pass and 4 existing live skips across full run plus serial retries (10 job test files timed out under parallel load, all passed serially). New daemon RPC tests independently verified 25/25 and host tests included in extension suite. Concurrent main UI changes merged cleanly; integrated main build and all 861 webview tests pass. Reviewed architecture and affected M3 design; updated _memory/basicTruths/systemArchitecture.md with replacement RPC ownership/lifecycle. M3 detached-work design unchanged because turn replacement adds no detached-job behavior or approval changes.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-16 17:19
---
executor: codex
session: 01a0ab39-6496-72f2-89db-d3beaa330292
starting: Implement composer and queue interrupt-and-send with verified turn sequencing in an isolated worktree.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ab39-6496-72f2-89db-d3beaa330292] Added an additional composer Interrupt and send action and replaced queued Send next. Daemon waits for interruption confirmation and actual turn completion before sending, preserves attachments, rejects duplicate pending replacements, and recovers drafts/queue entries on failure. Reviewed and merged at a41fb8f; full build and package tests pass, including serial reruns of timing-sensitive daemon tests and integrated-main UI coverage. Architecture reconciled in _memory/basicTruths/systemArchitecture.md.
<!-- SECTION:FINAL_SUMMARY:END -->

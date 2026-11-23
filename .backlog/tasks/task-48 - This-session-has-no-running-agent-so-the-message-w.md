---
id: TASK-48
title: >-
  This session has no running agent, so the message was not sent. Try again to
  restart it.
status: Done
assignee:
  - '@codex'
created_date: '2026-09-03 13:56'
updated_date: '2026-09-08 02:57'
labels: []
dependencies: []
type: bug
ordinal: 8000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implemented and merged: when sessions.send returns NotAttached, clear the stale resumed marker, resume, and retry the same text/attachments once automatically. Preserve attached-token feedback on success.

The retry is deliberately bounded and only applies to a known-unsent message. Resume refusal for an external live driver, repeated NotAttached, and other failures still surface an error. This is not general quota/backoff handling (TASK-32) or the separate runner lifecycle controls (TASK-46).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Locate the webview-to-daemon message-send path and its lifecycle/error handling.
2. Add one bounded automatic restart/retry only for the known no-running-agent condition, preserving no-double-send and live-driver safety.
3. Add a regression test, run focused verification, record checkpoint, and commit the worktree branch.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c; /root/task48] Implemented a single NotAttached-only recovery in ChatPanels.send(): discard the stale resumed marker, resume once, then resend the same text/attachments. Any retry failure is surfaced without another send. Verified `pnpm --filter @vsagent/protocol build`, `pnpm --filter vsagent exec vitest run test/chat-panel-send-failure.test.ts` (5 passed), and `pnpm --filter vsagent build`.

[01a07812-63a6-7af0-9697-6335a841bf8c; /root/task48] Checkpoint committed on codex/up-next-48: 027b122 (`fix: retry send after runner restart`). Awaiting parent review/merge; task remains In Progress.

[01a07812-63a6-7af0-9697-6335a841bf8c; /root/task48] Follow-up after parent integration: updated attachment regression for each turn's bounded NotAttached retry (eight calls across two persistent failures) and added attachedTokens coverage for a successful retry. Verified `pnpm build`; all 23 extension test files passed after the build generated webview assets.

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Reviewed and merged with ancestry preserved. Parent independently ran targeted regressions, pnpm build, and pnpm -r test on integrated main: 2109 passed, 4 existing skips. No material findings remain after integration review.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Backlog reconciliation: replaced stale/placeholder description with implemented behavior and explicit limits. Status remains Done. The recorded pnpm build / 2109 passed, 4 skipped result is the 2026-09-06 integrated checkpoint, not a fresh full-suite run on today's later commits. No live multi-window/keyboard/real-runner environment acceptance is claimed by this reconciliation. Related unfinished work remains on its own existing tasks.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-06 18:56
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task48
starting: Trace the no-running-agent send path and add a safe automatic restart/retry with regression coverage.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] Automatically resumes and retries a known-unsent NotAttached message once, preserving attachments and token feedback; external live-driver refusal and retry bounds covered. Independently verified send/attachment tests and final full suite. Merged into main; pnpm build and full suite (2109 passed, 4 skipped) verified.
<!-- SECTION:FINAL_SUMMARY:END -->

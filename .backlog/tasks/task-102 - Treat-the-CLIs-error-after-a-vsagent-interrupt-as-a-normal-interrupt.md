---
id: TASK-102
title: Treat the CLI's error after a vsagent interrupt as a normal interrupt
status: To Do
assignee: []
created_date: '2026-09-28 17:55'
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
- [ ] #1 An error_during_execution result that arrives after vsagent's own interrupt (while a permission was pending) does not surface a session error and leaves the session idle
- [ ] #2 Interrupt-and-send still delivers the queued message in that case
- [ ] #3 error_during_execution results not preceded by a vsagent interrupt still surface as errors
- [ ] #4 Tests cover the interrupt-with-pending-permission path and the unrelated-error path
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

---
id: TASK-106
title: Built job lifecycle test fails intermittently at sessions.create
status: To Do
assignee: []
created_date: '2026-09-29 03:56'
labels:
  - test
  - daemon
  - flaky
dependencies: []
priority: high
type: bug
ordinal: 213152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Release v0.4.0 (run 36518385062, attempt 1) failed in packages/daemon/test/built-job-lifecycle.test.ts. Two tests threw "TypeError: Cannot read properties of undefined (reading 'session')" at lines 120 and 193: `created.result.session.sessionId` after `first.call('sessions.create', { provider: 'codex', ... })`. The fixture call() resolves with the JSON-RPC response, so the daemon returned an error response rather than timing out; the test discards the error, so the cause is not visible in CI logs. Passed in v0.3.5 release and locally.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The actual sessions.create error in the failing case is identified and recorded
- [ ] #2 Root cause fixed in the daemon or the fixture (not a retry or longer timeout that masks it)
- [ ] #3 Test helpers surface the RPC error message when a call returns an error instead of a result
- [ ] #4 Test file passes repeatedly under CPU contention (e.g. 20 runs alongside the full daemon suite)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

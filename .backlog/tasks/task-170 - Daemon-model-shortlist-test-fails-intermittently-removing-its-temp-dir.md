---
id: TASK-170
title: Daemon model-shortlist test fails intermittently removing its temp dir
status: To Do
assignee: []
created_date: '2026-12-08T15:17:23Z'
labels:
  - test
  - flaky
  - daemon
dependencies: []
type: bug
ordinal: 351152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
During a full daemon run on the TASK-159.5 integration branch, test/model-shortlist.test.ts 'model shortlist RPCs > records a profiled resume with a model under the profile key' failed once with ENOTEMPTY when afterEach called rmSync on its sessionplane-shortlist-rpc-* temp dir after server.close(). It passed in 3 solo runs and 2 full daemon reruns. Something writes into the state dir after close resolves; candidates include a debounced store write (the new CopilotUsageStore or the model shortlist/list stores).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Identify which write lands in the state dir after DaemonServer.close() resolves
- [ ] #2 close() awaits or cancels that write so the directory is quiescent when close resolves
- [ ] #3 A test fails without the fix and passes with it, or the cause is shown to be outside the daemon with evidence
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

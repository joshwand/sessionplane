---
id: TASK-171
title: Webview settings-defaults test fails intermittently
status: To Do
assignee: []
created_date: '2026-12-08T15:17:26Z'
labels:
  - test
  - flaky
  - webview
dependencies: []
type: bug
ordinal: 352152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
On the merged feature/task-159-copilot-inference branch, packages/webview test/settings-defaults.test.tsx 'Session defaults > saves only the edited setting and prevents simultaneous unrelated drafts' failed once with 'expected false to be true' during pnpm -r test. It passed 3 times alone and in a full webview rerun (1217 passed). TASK-159.5 changed Settings.tsx (slot model selects), so a timing interaction there is possible.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Reproduce the failure (for example by repeated or loaded runs) or show the race in the test or component
- [ ] #2 Fix the race or the test's wait condition
- [ ] #3 The test passes in at least 20 consecutive full webview runs
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

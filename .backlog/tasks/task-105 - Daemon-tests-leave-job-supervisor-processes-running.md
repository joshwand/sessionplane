---
id: TASK-105
title: Daemon tests leave job-supervisor processes running
status: To Do
assignee: []
created_date: '2026-09-28 20:18'
updated_date: '2026-09-28 20:22'
labels: []
dependencies: []
type: bug
ordinal: 212152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
On 2026-09-28, 15 node job-supervisor.js --job-supervisor processes were running, started between Sep 14 and Sep 21, from the main checkout, old worktrees (.worktrees/task-67-native) and /private/tmp/vsagent-task-* copies, plus one from a vsagent-supervisor-paused-terminal temp dir. They appear to come from daemon test runs (e.g. built daemon detached-job lifecycle tests) that spawn a supervisor and never stop it. Find which tests spawn supervisors without teardown, make teardown kill them, and add a check that a test run leaves no supervisor behind. Do not kill the existing processes as part of the fix without asking; list them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Tests that spawn a job supervisor stop it in teardown, including on failure
- [ ] #2 A full daemon test run leaves no job-supervisor process behind (verified by a before/after process check)
- [x] #3 Existing leaked processes are listed for the user to decide on
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c8ace180-6846-4cd7-a0b8-fdae01380553] With user approval, sent SIGTERM to the 13 leaked supervisors (pids 3193 17331 20221 20603 25080 30745 34454 34949 35241 46113 47822 52598 74878: main checkout dist, .worktrees/task-67-native, /private/tmp/vsagent-task-36, -17-3-1, -17-5-e2e, and a paused-terminal temp dir). None remained afterwards. Supervisors under ~/.vscode/extensions were not touched.
<!-- SECTION:NOTES:END -->

---
id: TASK-168
title: Daemon tests fail intermittently under heavy machine load
status: To Do
assignee: []
created_date: '2026-12-04T05:58:32Z'
labels:
  - test
  - daemon
dependencies: []
ordinal: 349152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Full daemon suite runs on 2026-12-03, with a load average of 22 to 25 from other sessions, failed a different test each run, each in a file the change under test did not touch: built-job-lifecycle.test.ts ('keeps a supervisor-owned ticking job alive across a built daemon restart'), supervisor/output-failure.test.ts ('stops the child, records the log-failure reason and tells the client', about 15 s), and model-shortlist.test.ts ('ignores blank models, trims padded IDs, and trims stars'). Each passed when rerun alone (model-shortlist 3 of 3). Not yet shown on a baseline branch under the same load. See TASK-159.7 notes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each of the three tests is reproduced failing under load (for example with parallel CPU load or a reduced timeout) or shown not to depend on timing
- [ ] #2 The failing tests no longer depend on wall-clock timing, or their timeouts are justified and documented
- [ ] #3 The full daemon suite passes 3 runs in a row under comparable load
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

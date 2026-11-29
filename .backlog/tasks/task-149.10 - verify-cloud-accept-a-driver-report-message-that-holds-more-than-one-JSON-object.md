---
id: TASK-149.10
title: >-
  verify-cloud: accept a driver report message that holds more than one JSON
  object
status: To Do
assignee: []
created_date: '2026-11-29T07:22:09Z'
labels:
  - verification
  - infra
dependencies: []
parent_task_id: TASK-149
type: bug
ordinal: 293152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Run 2026-11-29T07-09-40-734Z-85232 (TASK-135) was scored FAIL on every item although the driver tested them: its final message held a malformed report (a stray empty object in the items array), the line "Correction: ... This is the corrected final answer:", and then a valid report. run.mjs parses the whole message as one JSON value, so it failed with "Unexpected non-whitespace character after JSON" and recorded "driver returned no verdict" for each item. The driver returns its report in its final message (scripts/verify-cloud/driver-prompt.md), and the parsing and schema helpers live in scripts/verify-cloud/run-lib.mjs (tested by pnpm test:verify-run). Design: _memory/knowledgeBase/designs/cloud-verification.md.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 When the driver's final message contains several JSON objects, the run uses the last one that passes the report schema
- [ ] #2 A message with no valid report still fails every item, as today
- [ ] #3 driver-prompt.md tells the driver to end with exactly one JSON report object and nothing after it, and to restate the whole report instead of appending a correction
- [ ] #4 run-lib unit tests cover a message with a malformed report followed by a corrected one, prose around the JSON, and no valid report
- [ ] #5 cloud-verification.md describes the parsing rule
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

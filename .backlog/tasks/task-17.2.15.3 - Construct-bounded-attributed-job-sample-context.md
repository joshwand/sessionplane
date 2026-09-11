---
id: TASK-17.2.15.3
title: Construct bounded attributed job sample context
status: To Do
assignee: []
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 00:21'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.10
parent_task_id: TASK-17.2.15
type: feature
ordinal: 17203
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver bounded manual sample/feed text with job provenance, cursor ranges, timestamps and explicit head/tail elision for TASK-17.2.15.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The complete delivered message respects the approved 32KiB/400-line ceiling and preserves UTF-8/control-safe output.
- [ ] #2 Tests cover omitted-byte counts, retained-output gaps, explicit ranges and visible attribution.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:21
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Split existing bounded manual-message construction scope; implementation not started.
---
<!-- COMMENTS:END -->

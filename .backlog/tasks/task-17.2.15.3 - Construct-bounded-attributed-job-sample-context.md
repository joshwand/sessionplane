---
id: TASK-17.2.15.3
title: Construct bounded attributed job sample context
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 06:39'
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
- [x] #1 The complete delivered message respects the approved 32KiB/400-line ceiling and preserves UTF-8/control-safe output.
- [x] #2 Tests cover omitted-byte counts, retained-output gaps, explicit ranges and visible attribution.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_service. Unmerged formatter456c334 compiles and4 focused tests pass. Root review found head/tail could be fully elided on ordinary large pages, logical retention gaps incorrectly counted against scan cap, repeated gap counting and missing command/cwd. Fixes and real-output-store regressions are underway; not approved or integrated.

[01a08db4-b63a-77c1-acfd-031a000dc684] Review of1bdf1de confirms efficient bounded tail primitive required. Added .15.3.1 helper deliverable; formatter remains compiling but unapproved, with exact render budget/Unicode metadata fixes and real dense-line tests still owed.

[01a08db4-b63a-77c1-acfd-031a000dc684] Resumed after executor quota interruption; /root/adopt_service preserved formatter work and reached325874f. Now bounded head+tail owner reads with actual delivered cursor metadata and safe attribution; focused8 tests and typecheck pass in agent run. Root build/testing and independent /root/acceptance_provider review underway. Not yet integrated.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:21
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Split existing bounded manual-message construction scope; implementation not started.
---

created: 2026-09-11 00:44
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting independently isolated bounded message formatter; files partitioned from receipt coordinator.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root merged reviewed formatter446deb2 as4192689. Independent acceptance_provider approval; root workspace build and focused9 tests pass, including real retained gaps/dense logs/pendingUTF8, complete payload limits and safe attribution.
<!-- SECTION:FINAL_SUMMARY:END -->

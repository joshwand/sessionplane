---
id: TASK-42
title: Sidebar clock test fails near midnight
status: To Do
assignee: []
created_date: '2026-08-28 06:50'
labels: []
dependencies: []
ordinal: 60000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/webview/test/sidebar-view.test.tsx, "Sidebar clock > shows current times after a hidden view is re-shown, not the ones it was parked with", fails deterministically when run close to local midnight. Observed failing at 23:50 PDT on 2026-08-27, and confirmed pre-existing: it fails identically at commit ac10115, before the TASK-31.4 provider-failover work began, so it is not caused by that work.

The test asserts on rendered wall-clock times after re-showing a parked view. Something in it is date-boundary sensitive, so a run spanning or approaching midnight compares times across different days.

Related, same anti-pattern of tests racing real time rather than controlling it: packages/daemon/test/bg-job-resume.test.ts:205-208 uses a fixed-deadline poll loop, and packages/daemon/test/feed-sidecars.test.ts:319-339 uses a fixed real-time settle budget. Both flake under concurrent `pnpm -r test` load. All three should control time (fake timers or an injected clock) rather than depending on when the suite happens to run.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The sidebar clock test passes when run at any time of day, including across local midnight
- [ ] #2 The test controls time rather than reading the real clock
- [ ] #3 bg-job-resume.test.ts and feed-sidecars.test.ts no longer depend on wall-clock deadlines
<!-- AC:END -->

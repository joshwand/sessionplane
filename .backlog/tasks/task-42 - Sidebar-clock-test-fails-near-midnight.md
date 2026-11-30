---
id: TASK-42
title: Sidebar clock test fails near midnight
status: To Do
assignee: []
created_date: '2026-08-28T06:50:00Z'
updated_date: '2026-11-30T07:08:41Z'
labels: []
dependencies: []
ordinal: 60000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/webview/test/sidebar-view.test.tsx, "Sidebar clock > shows current times after a hidden view is re-shown, not the ones it was parked with", fails deterministically when run close to local midnight. Observed failing at 23:50 PDT on 2026-08-27, and confirmed pre-existing: it fails identically at commit 26cbf33, before the TASK-31.4 provider-failover work began, so it is not caused by that work.

The test asserts on rendered wall-clock times after re-showing a parked view. Something in it is date-boundary sensitive, so a run spanning or approaching midnight compares times across different days.

Related, same anti-pattern of tests racing real time rather than controlling it: packages/daemon/test/bg-job-resume.test.ts:205-208 uses a fixed-deadline poll loop, and packages/daemon/test/feed-sidecars.test.ts:319-339 uses a fixed real-time settle budget. Both flake under concurrent `pnpm -r test` load. All three should control time (fake timers or an injected clock) rather than depending on when the suite happens to run.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The sidebar clock test passes when run at any time of day, including across local midnight
- [ ] #2 The test controls time rather than reading the real clock
- [ ] #3 bg-job-resume.test.ts and feed-sidecars.test.ts no longer depend on wall-clock deadlines
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[5f0c0403-87b4-4294-82f2-a75901c026b3] Blast radius is much larger than this task records. At 2026-08-31 00:02 PDT on merged main (e1e7cbf), packages/webview/test/sidebar-view.test.tsx failed 77 of its 141 tests, and the webview package failed 88 of 783 overall - not the single clock test named in the description. The dominant failure is "no row rendered for session a: expected null not to be null" and "Unable to find an element with the text: session a", meaning the sidebar renders no session rows at all near midnight rather than merely showing wrong wall-clock times. Either the date-boundary sensitivity reaches the row-building path as well as the clock, or there is a second bug in the same area.

Proven time-dependent and not a regression: the identical files passed at roughly 23:40 PDT and failed at 00:02 PDT in the same worktree with no code change between the runs, and the commit merged in between touches no sidebar code at all (git diff --name-only 4a4492b e1e7cbf has no sidebar match). AC1 should be read as covering the whole file, not one test.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-23 04:23

---

executor: claude
session: 6e78991e-8150-4a9b-bd30-6be16b7fc01a
Reproduced on main 2026-11-22 (pre- and post-d964ce2): sidebar-view.test.tsx "Sidebar clock" > "advances the relative times on its own, with no host push" and "shows current times after a hidden view is re-shown, not the ones it was parked with" fail (2 of 150). Seen during the TASK-78.7 full-suite run; not investigated.

---

created: 2026-11-30T07:08:41Z

---

executor: claude
session: 9301883a-fea1-4c26-942f-6424d74368d2
Seen again 2026-11-28/29 during TASK-78.8 step 1: the same two "Sidebar clock" tests failed in both the baseline and final runs of a worktree agent (unmodified and renamed trees), then passed (1191/1191) in an orchestrator rerun shortly after, around the local date change. Consistent with the time-of-day dependence described here. A failure also stops plain `pnpm -r test` before daemon and extension run; agents need `--no-bail` to see the full suite.

---
<!-- COMMENTS:END -->

---
id: TASK-72
title: Match streaming response typography to completed responses
status: Pending Review
assignee: []
created_date: '2026-09-10 23:43'
updated_date: '2026-09-10 23:53'
labels: []
dependencies: []
type: bug
ordinal: 79000
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Streaming and completed assistant Markdown use matching typography
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect live and completed assistant markup and the shared styles.
2. Give live Markdown the completed assistant class without applying it to thinking-only output.
3. Run a focused webview test/build check; record the result and commit the change.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db1-6d11-75e0-8a0b-2068e0762430] Implemented the conditional live-row class: streamed Markdown now uses `.item.assistant`, which owns the completed-response font, text color, and 76ch measure; thinking-only rows retain `item live-item` and `.live-thinking`. Added an App-level host-message regression test for both paths. Focused Vitest could not run because the isolated worktree lacks linked package dependencies and npm DNS is unavailable (ENOTFOUND); `git diff --check` passes. Browser verification remains for the parent orchestration.

[01a08db1-6d11-75e0-8a0b-2068e0762430] Parent /root integrated 8eae1cf with merge. Adversarial review /root/review_visuals found typography change sound and thinking-only preserved. Parent build passes and App delta regression tests pass 2/2. Browser computed-style verification stalled; visual acceptance remains unchecked. Reduced-concurrency workspace suite pending.

[01a08db1-6d11-75e0-8a0b-2068e0762430] Final verification: integrated build passed; webview 41 files / 829 tests passed, including 2 new App text/thinking delta tests. Both changes reviewed and merged, worktrees cleaned. Browser visual acceptance remains pending; no computed-style claim made.

[01a08db1-6d11-75e0-8a0b-2068e0762430] Extension verification also passed: 26 files / 336 tests with local sockets allowed. All packages checked; only live visual review remains.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-10 23:44
---
executor: 
session: 
agent: /root/stream_typography
starting: make live response prose inherit the completed assistant item typography while preserving thinking-only rendering.
---
<!-- COMMENTS:END -->

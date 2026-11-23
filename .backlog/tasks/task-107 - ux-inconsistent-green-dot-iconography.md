---
id: TASK-107
title: 'ux: inconsistent green dot iconography'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-29 04:06'
updated_date: '2026-11-21 02:16'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/session-view-visual-spec.md
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Solid saturated green dots in the session view read as either "active" or "new", but they are drawn for finished work: completed tool calls (`blocks.tsx` statusGlyph `●` + `.status-ok`), the subagent lane header (same glyph), the header idle dot, test-card passed counts/badge, and completed plan entries, all via `--va-done` (`charts.green`). The sidebar already dropped green for done (B35).

Agreed design (2026-10-03): see "Status marks" in `_memory/knowledgeBase/designs/session-view-visual-spec.md`. Succeeded = muted-green `✓`; pending = blue turning circular-arrows mark shared with the sidebar; header idle = sidebar idle treatment; passed/completed text = muted green.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Completed tool calls and completed subagent lane headers render a muted-green ✓ instead of a solid green ●
- [x] #2 Pending tool calls and running subagent lane headers render the blue turning circular-arrows mark used by the sidebar; the lane header shows no second pulsing dot
- [x] #3 Session header dot uses the turning mark while running and the sidebar idle treatment (solid muted grey) when idle
- [x] #4 Test-card passed counts/badge and completed plan entries use the muted green, not --va-done at full strength
- [x] #5 No session-view element draws a solid saturated green circle; full-strength green remains only on diff additions (--va-add)
- [x] #6 Turning marks stop under prefers-reduced-motion and keep their shape
- [x] #7 Muted green succeeded mark is legible (>= 3:1 non-text contrast) on Dark Modern and Light Modern
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[150b4a83-b3d8-4a9e-8c1e-d8fced127537] Implemented on branch worktree-agent-a7f65aeb1675236bb: shared RunningGlyph, StatusMark (check/turning/cross with aria-label), header turning mark and solid idle dot, --va-done-muted token (60% green, 5.98-8.29:1), lane-header pulsing dot removed. Webview 958 tests pass, build ok. Pending orchestrator review.

[150b4a83-b3d8-4a9e-8c1e-d8fced127537] Merged to main as b0bac00 (branch commits a23eb7b, e22b4cd, 4e4b76e, 6f74bf6). Orchestrator fix 6f74bf6: header running mark wrapped in .status-spinner-slot to keep the statusDetail tooltip the dot had; .status-pending colour set to --va-running. Verified: pnpm -r build ok; webview 958/958, protocol 66, session-view 75, transcript 213; daemon 1 failure in built-job-lifecycle (known flake TASK-106, no daemon diff). Adversarial review (Sonnet): no unmet AC. Docs: session-view-visual-spec.md Status marks matches the build; systemArchitecture.md needs no change (presentational component only). Not yet verified in the running extension: visual alignment of the svg mark vs the check glyph in tool rows (baseline align) and header spacing (11px mark replaces 8px dot).

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed b0bac00 on main. Owner confirmed the marks look right in VS Code; all ACs ticked.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:38
---
executor: claude
session: 150b4a83-b3d8-4a9e-8c1e-d8fced127537
Design agreed with user and recorded in session-view-visual-spec.md (Status marks). Ready for implementation.
---

created: 2026-10-04 05:40
---
executor: claude (subagent); session: 150b4a83-b3d8-4a9e-8c1e-d8fced127537; starting: implementing status marks
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Session view uses a muted-green check for completed tool calls and lane headers, the shared blue turning mark for pending and running, a turning mark and solid grey idle dot in the header, and muted green for passed counts and completed plan entries; turning marks stop under reduced motion. Merged as b0bac00; webview 958/958, build ok, muted green contrast 5.98-8.29:1. Confirmed by the owner in VS Code.
<!-- SECTION:FINAL_SUMMARY:END -->

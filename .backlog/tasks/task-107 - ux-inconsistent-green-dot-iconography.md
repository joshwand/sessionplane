---
id: TASK-107
title: 'ux: inconsistent green dot iconography'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-29 04:06'
updated_date: '2026-10-04 05:47'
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
- [ ] #1 Completed tool calls and completed subagent lane headers render a muted-green ✓ instead of a solid green ●
- [ ] #2 Pending tool calls and running subagent lane headers render the blue turning circular-arrows mark used by the sidebar; the lane header shows no second pulsing dot
- [ ] #3 Session header dot uses the turning mark while running and the sidebar idle treatment (solid muted grey) when idle
- [ ] #4 Test-card passed counts/badge and completed plan entries use the muted green, not --va-done at full strength
- [ ] #5 No session-view element draws a solid saturated green circle; full-strength green remains only on diff additions (--va-add)
- [ ] #6 Turning marks stop under prefers-reduced-motion and keep their shape
- [ ] #7 Muted green succeeded mark is legible (>= 3:1 non-text contrast) on Dark Modern and Light Modern
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[150b4a83-b3d8-4a9e-8c1e-d8fced127537] Implemented on branch worktree-agent-a7f65aeb1675236bb: shared RunningGlyph, StatusMark (check/turning/cross with aria-label), header turning mark and solid idle dot, --va-done-muted token (60% green, 5.98-8.29:1), lane-header pulsing dot removed. Webview 958 tests pass, build ok. Pending orchestrator review.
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

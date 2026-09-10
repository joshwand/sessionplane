---
id: TASK-71
title: Let subagent lanes use available transcript width
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-10 23:43'
updated_date: '2026-09-10 23:49'
labels: []
dependencies: []
type: bug
ordinal: 79000
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Subagent lanes expand with wide transcript panels and remain contained on narrow panels
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Remove the fixed 76ch width cap from subagent lanes so the surrounding transcript can supply the available width.
2. Retain the subagent scroller as the horizontal-overflow boundary and update comments/redundant nested sizing to reflect that ownership.
3. Inspect the focused stylesheet diff and run the narrow available webview check if it validates CSS processing.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-4711-7490-bb63-2c43ae51205e] Removed the subagent 76ch lane cap and obsolete nested override; retained `.subagent-scroll { overflow: auto; }` as the horizontal containment boundary. `git diff --check` passed. Focused webview build was attempted but could not resolve uncached dependencies because npm DNS is unavailable in this sandbox; parent will run the headless Chrome layout check.

[01a08db4-4711-7490-bb63-2c43ae51205e] Reviewer found the lane-scroll test required the deleted nested max-width reset. Replaced that stale assertion with a contract assertion that no selector containing `.item.subagent` declares `max-width`, preserving wide lanes at every nesting level. Test count unchanged at 8 cases. Focused Vitest was not rerun here because the failed dependency install left this worktree without executable package links; parent already reports App regression 2/2 and integrated build passing.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-10 23:43
---
executor: codex
session: 01a08db4-4711-7490-bb63-2c43ae51205e
parent session: 01a08db1-6d11-75e0-8a0b-2068e0762430
agent: /root/lane_width
starting: widen subagent lanes while retaining horizontal containment.
---
<!-- COMMENTS:END -->

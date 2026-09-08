---
id: TASK-59
title: Make sidebar session status readable without guessing
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-05 04:39'
updated_date: '2026-09-05 06:06'
labels: []
dependencies: []
ordinal: 69000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The sidebar status marks and the row tooltip do not let a user tell what state a session is in. Two grey circles (filled = done, hollow ring = idle) differ only by fill, the hollow ring also stands for the unknown state, and unknown contributes an empty status word so its tooltip has no status line at all. The tooltip also omits every fact a user needs to tell two sessions apart: which runner drives it, which model, which auth, how much context is used, and which permission mode it is in.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A user can tell idle from unknown from done by looking at a row
- [ ] #2 Every session row tooltip states a concrete status
- [ ] #3 Session row tooltip carries runner, model, auth, context usage, and permission mode when known
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[786630eb-ad36-44e8-8b27-43b47376cfad] TASK-59.3 and TASK-59.4 merged to main. Full workspace suite after both merges: 2077 passed, 4 skipped, 0 failed. Still unverified visually: the unknown dashed ring against the now-hollow done ring at 8px.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 05:01
---
session: 786630eb-ad36-44e8-8b27-43b47376cfad
both subtasks implemented and merged to main (7f2d9f0, 10411f4). Workspace suite green: 2066 passed, 4 skipped. Held open pending a visual check of the unknown mark in the running extension — the dashed ring is 1.5px dashes on an 8px circle and may not read at that size.
---
<!-- COMMENTS:END -->

---
id: TASK-59
title: Make sidebar session status readable without guessing
status: To Do
assignee: []
created_date: '2026-09-05 04:39'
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

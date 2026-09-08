---
id: TASK-70
title: >-
  claude: cannot set permission mode to bypassPermissions because the session
  was not launched with --allow-dangerously-skip-permissions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 17:22'
updated_date: '2026-09-08 17:23'
labels: []
dependencies: []
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Fresh and resumed Claude runners support explicitly switching to bypassPermissions without changing the initial selected mode.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Verify SDK launch option for runtime bypass mode changes.
2. Set the launch capability while preserving the selected permission mode and add regression coverage for fresh/resumed runners.
3. Review, run build and workspace tests, merge and close task.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 17:23
---
executor: codex
session: 01a0820b-58d7-75e1-9197-4919c1480e2f
starting: Investigate Claude launch capability required for runtime bypassPermissions switching.
---
<!-- COMMENTS:END -->

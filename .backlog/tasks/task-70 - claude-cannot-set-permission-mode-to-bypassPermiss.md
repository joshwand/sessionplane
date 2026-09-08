---
id: TASK-70
title: >-
  claude: cannot set permission mode to bypassPermissions because the session
  was not launched with --allow-dangerously-skip-permissions
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 17:22'
updated_date: '2026-09-08 17:27'
labels: []
dependencies: []
modified_files:
  - packages/daemon/src/runners/claude-sdk.ts
  - packages/daemon/test/claude-sdk-permissions.test.ts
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
1. Capture the SDK query options through the existing runner mock for fresh and resumed launches.
2. Require the bypass launch capability while preserving any selected initial permission mode, then verify a runtime switch reaches the SDK.
3. Run the focused daemon test and typecheck, record the checkpoint, and commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0820b-58d7-75e1-9197-4919c1480e2f; subagent /root/fix_task70] Confirmed installed SDK supports allowDangerouslySkipPermissions and ClaudeSdkRunner currently passes only permissionMode; tests will exercise fresh/resumed selected modes, initial bypass, and omitted mode at the SDK mock boundary.

[01a0820b-58d7-75e1-9197-4919c1480e2f; subagent /root/fix_task70] Verified increment: ClaudeSdkRunner now always passes allowDangerouslySkipPermissions: true while retaining an explicit initial permissionMode or leaving it unset. Added mock-boundary regression cases for fresh/resumed starts with plan, bypassPermissions, and undefined initial mode; each confirms runtime setPermissionMode(bypassPermissions) reaches the SDK. Verified pnpm --filter @vsagent/daemon exec vitest run test/claude-sdk-permissions.test.ts (10 passed) and pnpm --filter @vsagent/daemon build.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 17:23
---
executor: codex
session: 01a0820b-58d7-75e1-9197-4919c1480e2f
starting: Investigate Claude launch capability required for runtime bypassPermissions switching.
---
<!-- COMMENTS:END -->

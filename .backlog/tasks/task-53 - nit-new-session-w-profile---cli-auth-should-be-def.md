---
id: TASK-53
title: 'nit: new session w profile - cli auth should be default'
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-04 06:13'
updated_date: '2026-09-06 19:00'
labels: []
dependencies: []
type: bug
ordinal: 11000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:BEGIN -->
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Make the first agent’s unprofiled CLI-auth row the Quick Pick preselection while retaining all configured profiles as explicit choices.
2. Add a picker regression test for the selected default when a primary profile exists.
3. Run the focused extension test and commit the verified change.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07814-98e6-7b13-b78e-fce023e364f6] Research: profiles are currently emitted before CLI-auth rows, and no QuickPickItem has `picked`; VS Code therefore preselects the first configured profile. Scope remains picker + unit test only.

[01a07814-98e6-7b13-b78e-fce023e364f6] Implemented: moved each agent section's CLI-auth row ahead of profile rows, making Claude CLI auth the real single-select Enter default while preserving explicit profile choices. Added regression coverage with configured Claude primary profile. Verified `pnpm --filter @vsagent/protocol build` and `pnpm --filter vsagent exec vitest run test/agent-profile-picker.test.ts` (11 passed).
<!-- SECTION:NOTES:END -->

<!-- SECTION:DESCRIPTION:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-06 18:57
---
executor: codex
parent session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task53
agent thread: 01a07814-98e6-7b13-b78e-fce023e364f6
starting: inspect profile-picker default selection and add focused regression coverage.
---
<!-- COMMENTS:END -->

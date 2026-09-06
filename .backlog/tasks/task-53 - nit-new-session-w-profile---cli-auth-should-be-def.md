---
id: TASK-53
title: 'nit: new session w profile - cli auth should be default'
status: Done
assignee:
  - '@codex'
created_date: '2026-09-04 06:13'
updated_date: '2026-09-06 19:22'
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
1. Put CLI authentication first in each agent section so single-select Enter defaults to CLI auth; retain explicit profile choices. 2. Verify configured-profile default behavior with picker tests. 3. Independently build/test integrated code and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07814-98e6-7b13-b78e-fce023e364f6] Research: profiles are currently emitted before CLI-auth rows, and no QuickPickItem has `picked`; VS Code therefore preselects the first configured profile. Scope remains picker + unit test only.

[01a07814-98e6-7b13-b78e-fce023e364f6] Implemented: moved each agent section's CLI-auth row ahead of profile rows, making Claude CLI auth the real single-select Enter default while preserving explicit profile choices. Added regression coverage with configured Claude primary profile. Verified `pnpm --filter @vsagent/protocol build` and `pnpm --filter vsagent exec vitest run test/agent-profile-picker.test.ts` (11 passed).

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Reviewed and merged with ancestry preserved. Parent independently ran targeted regressions, pnpm build, and pnpm -r test on integrated main: 2109 passed, 4 existing skips. No material findings remain after integration review.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] CLI authentication is the first selectable new-session row, so Enter uses local CLI auth even with configured profiles. Explicit profiles remain selectable. Picker regression and final full suite passed. Merged into main; pnpm build and full suite (2109 passed, 4 skipped) verified.
<!-- SECTION:FINAL_SUMMARY:END -->

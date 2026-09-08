---
id: TASK-59.2
title: >-
  Put runner, model, auth, context, and permission mode on the sidebar row
  tooltip
status: Done
assignee:
  - '@claude'
created_date: '2026-09-05 04:40'
updated_date: '2026-09-05 05:00'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 71000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sessionRowTooltip (packages/webview/src/sidebar/model.ts around line 485) emits title, status and time, branch, worktree, trailing facts, activity, error detail, project path, and session id. Session already carries provider, model, contextUsage, permissionMode, and activeProfileId, none of which reach the tooltip. Auth is the profile driving the session, or the local CLI credentials when no profile is set. Add these as tooltip lines, omitted when unknown, in the same one-fact-per-line style the function already uses.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Tooltip names the runner or provider driving the session
- [x] #2 Tooltip names the model when known
- [x] #3 Tooltip names the auth in use: the provider profile driving the session, or the local CLI credentials when none is set
- [x] #4 Tooltip reports context usage
- [x] #5 Tooltip reports permission mode when known
- [x] #6 Lines with no value behind them are omitted rather than drawn empty
- [x] #7 Unit tests in packages/webview cover each new tooltip line, present and absent
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[786630eb-ad36-44e8-8b27-43b47376cfad] Added provider, model, permissionMode, contextUsage, activeProfileId to SidebarSessionRow; sessionRowTooltip now appends runner/model/auth/mode/context lines after the session id, reusing contextMeterText from ComposerToolbar.tsx rather than a second context formatter. Runner and auth lines are always present (absent provider reads as Claude, absent activeProfileId reads as local CLI credentials, per Session's own field comments); model/mode/context are omitted when unknown. activeProfileId is shown as its raw id since no ProviderProfile list reaches the webview yet (no RPC change made, per brief's stop-and-report instruction). Updated two pre-existing tooltip fixtures in sidebar-view.test.tsx and one in sidebar-model.test.ts for the new always-present lines; added two new tests covering all-fields-present and all-optional-fields-absent. Verified: pnpm --filter @vsagent/webview exec vitest run test/sidebar-model.test.ts (105 passed), full webview suite (825 passed), pnpm -r build (clean), pnpm -r test (2070 passed, 4 skipped, 0 failed).

[786630eb-ad36-44e8-8b27-43b47376cfad] orchestrator review: extracted contextMeterText/formatTokens into packages/webview/src/context-meter.ts so sidebar/model.ts no longer imports the ComposerToolbar component module; ComposerToolbar re-exports both for existing callers. Full workspace suite green (2070 passed). Merged to main.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 04:48
---
session: 786630eb-ad36-44e8-8b27-43b47376cfad
starting: enriching the sidebar row tooltip with runner, model, auth, context, permission mode
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added five new tooltip lines to sessionRowTooltip in packages/webview/src/sidebar/model.ts: runner (always present, Claude/Codex), model (when known), auth (always present: profile id or 'local CLI credentials'), permission mode (when known), and context usage (reusing contextMeterText). New SidebarSessionRow fields (provider, model, permissionMode, contextUsage, activeProfileId) are populated in buildRows from Session. Verified with pnpm -r build (clean) and pnpm -r test (2070 passed, 0 failed), including new unit tests in sidebar-model.test.ts covering all fields present and all-optional-absent.
<!-- SECTION:FINAL_SUMMARY:END -->

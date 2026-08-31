---
id: TASK-31.5
title: Choose a provider profile when starting a session
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-31 00:01'
updated_date: '2026-08-31 03:34'
labels: []
dependencies:
  - TASK-31.3
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 62000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session takes its provider profile only from vsagent.claude.primaryProfile / vsagent.codex.primaryProfile, read at creation in packages/extension/src/extension.ts:607. Running one session on OpenRouter and the next on the Anthropic API means editing settings between them.

Fold the profile choice into the agent quick-pick that createSession already shows. pickAgentProvider (extension.ts:947) offers two hardcoded items today; it becomes a single pick over agent and profile, with separator rows per agent so each item stays one line, the settings-configured profile first and marked as the default so the flow stays one keystroke for anyone who does not care, and a row for running on the CLI existing auth. The choice applies to that session only and does not write back to settings.

Design and rationale: _memory/knowledgeBase/designs/session-profile-selection.md (creation section). Downstream wiring already exists - createSession sets params.profile, params.profileSecret, params.model and records the mapping through sessionProfiles.set - so the change is where those values come from.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The agent quick-pick at session creation lists each profile that serves that agent, plus a row for the CLI existing auth
- [ ] #2 The profile configured in settings sorts first for its agent and is marked as the default, so accepting the pick unchanged reproduces current behaviour
- [ ] #3 Each row shows the model the choice would run on
- [ ] #4 Selecting a profile with no stored key and no ambient env var prompts for the key and stores it in SecretStorage before the session starts; cancelling returns to the pick rather than starting a doomed session
- [ ] #5 The picked profile applies to that session only and nothing is written to settings.json
- [ ] #6 The session records the picked profile so a restart re-resolves the same one
- [ ] #7 vsagent.newSessionInProject gets the same pick
- [ ] #8 Tests cover default-row selection, an explicit non-default profile, the unprofiled row, and the missing-credential prompt
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[5f0c0403-87b4-4294-82f2-a75901c026b3] Implemented pickAgentAndProfile in packages/extension/src/agent-profile-picker.ts, wired into createSession (extension.ts). Combined quick-pick lists both agents with separator rows, settings primary first marked default, model shown per row, missing-credential rows prompt via showInputBox and store into SecretStorage before continuing (cancel loops back to the pick). createSession now derives selectedProfile/selectedModel by comparing the pick against resolveProfilePreferences (cwd-scoped), so accepting the default row reproduces prior behaviour exactly (AC2), and sessionProfiles.set now records whichever profile was selected (AC6), covering both new-session paths since newSessionInProject shares createSession (AC7). No settings writes anywhere in the new path (AC5). Added test/agent-profile-picker.test.ts: default-row acceptance, explicit non-default profile, CLI-own-auth row, missing-credential prompt success and cancel-returns-to-pick, and item-shape checks for default/model/no-key-stored/separators (AC8). Verified: pnpm --filter extension vitest run (295 passed), pnpm -r test (1922 passed across all packages), tsc --noEmit clean, esbuild bundle succeeded. Did not touch packages/webview, daemon, or protocol per scope. Not yet checked off ACs or changed status; leaving that to finalization.

test simple note two

session-test Fixed the folder-scope defect from the prior review. createSession non-default-profile branch used the pickers stale unscoped profile instead of re-resolving against cwd-scoped profilePreferences. Extracted resolvePickedProfile in agent-profile-picker.ts so both branches share the re-resolution and it is unit-testable.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Fixed the folder-scope defect from the prior adversarial review pass. createSession non-default-profile branch used the pickers stale unscoped ProviderProfile instead of re-resolving against cwd-scoped profilePreferences. Extracted resolvePickedProfile in agent-profile-picker.ts so both the default and non-default branches share the re-resolution and it is unit-testable outside the activate closure. Chose to abort session creation with an error message when the picked id is absent from the cwd-scoped set, rather than fall back to the primary or the stale profile, since starting a session against a definition the user did not choose is worse than a clear retryable failure. Added 4 tests to test/agent-profile-picker.test.ts: folder-override re-resolution of an explicit non-default pick, the not-in-cwd-scope failure using a custom profile that only exists at a higher settings scope, the default-row passthrough, and the CLI-own-auth passthrough. Confirmed the tests fail against pre-fix code by stashing the src changes and re-running, then restored. Verified vitest run test/agent-profile-picker.test.ts 10 passed, pnpm typecheck clean, pnpm build clean, pnpm -r test 299 extension and 783 webview and full workspace green. Scope held to packages/extension only. Committed on task-31-ui at 9704db0. Left AC checkboxes and status untouched per instructions.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-08-31 00:22
---
session: 5f0c0403-87b4-4294-82f2-a75901c026b3
starting: delegating implementation of the creation-time profile pick in packages/extension
---
<!-- COMMENTS:END -->

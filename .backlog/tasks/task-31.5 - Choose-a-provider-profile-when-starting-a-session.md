---
id: TASK-31.5
title: Choose a provider profile when starting a session
status: Done
assignee:
  - '@claude'
created_date: '2026-08-31 00:01'
updated_date: '2026-11-21 22:41'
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
Implemented on main: one agent/profile picker shared by normal, other-workspace, and sidebar project session creation. Selection is per-session and does not update settings. TASK-53 makes CLI authentication the initial default; TASK-44 resolves cwd before the picker and recognizes scoped environment credentials.

Remaining: AC3 requires the model on every selectable row, but the CLI-auth row currently shows only its authentication description. AC6 still needs an integration test proving the actual creation path records the explicitly picked profile, then re-resolves it after restart. Existing tests cover profile-id storage/re-resolution primitives, not the complete createSession closure.

Historical design and implementation notes below are retained; the configured-profile-first requirement is superseded by TASK-53.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The agent quick-pick at session creation lists each profile that serves that agent, plus a row for the CLI existing auth
- [x] #2 CLI authentication is the initial selectable default for each agent; configured profiles remain explicit choices (TASK-53 supersedes the original configured-profile-first default).
- [ ] #3 Each row shows the model the choice would run on
- [x] #4 Selecting a profile without a stored or usable ambient/configured environment credential prompts for an API key and stores it in SecretStorage; cancelling returns to the pick. Scoped env/envSecrets credentials avoid a redundant prompt (TASK-44).
- [x] #5 The picked profile applies to that session only and nothing is written to settings.json
- [ ] #6 The session records the picked profile so a restart re-resolves the same one
- [x] #7 vsagent.newSessionInProject gets the same pick
- [x] #8 Tests cover default-row selection, an explicit non-default profile, the unprofiled row, and the missing-credential prompt
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[5f0c0403-87b4-4294-82f2-a75901c026b3] Implemented pickAgentAndProfile in packages/extension/src/agent-profile-picker.ts, wired into createSession (extension.ts). Combined quick-pick lists both agents with separator rows, settings primary first marked default, model shown per row, missing-credential rows prompt via showInputBox and store into SecretStorage before continuing (cancel loops back to the pick). createSession now derives selectedProfile/selectedModel by comparing the pick against resolveProfilePreferences (cwd-scoped), so accepting the default row reproduces prior behaviour exactly (AC2), and sessionProfiles.set now records whichever profile was selected (AC6), covering both new-session paths since newSessionInProject shares createSession (AC7). No settings writes anywhere in the new path (AC5). Added test/agent-profile-picker.test.ts: default-row acceptance, explicit non-default profile, CLI-own-auth row, missing-credential prompt success and cancel-returns-to-pick, and item-shape checks for default/model/no-key-stored/separators (AC8). Verified: pnpm --filter extension vitest run (295 passed), pnpm -r test (1922 passed across all packages), tsc --noEmit clean, esbuild bundle succeeded. Did not touch packages/webview, daemon, or protocol per scope. Not yet checked off ACs or changed status; leaving that to finalization.

Code lives on branch task-31-ui, commit 3ba6d21, NOT on main. AC6 is the open gap: sessionProfiles.set recording the picked profile has no unit test, since createSession is a closure inside activate() with no exported seam. Notes restored from the branch after a git reset --hard on main discarded them.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Adversarial review: AC6 holds - the picked id persists to globalState and is re-resolved on restart via sessionProfiles.resolve in chat-panel.ts:263,532. But a real defect was found in the non-default branch. pickAgentAndProfile is called at extension.ts:567 with an unscoped getConfiguration(CONFIG_SECTION), before cwd is known. The default-match branch re-resolves against the cwd-scoped config at line 613; the non-default branch at line 625 uses the picker stale profile object with no equivalent lookup. In a multi-root workspace where a folder overrides a non-primary profile base URL, credential env var, or model catalog, explicitly picking that profile creates the session against the wrong definition while recording the correct id, so the discrepancy is invisible. No test covers folder scope. Also confirmed clean: the credential prompt loop cannot spin or strand, and no key reaches settings.json or any log line (TASK-31 AC2).
[5f0c0403-87b4-4294-82f2-a75901c026b3] Fixed the folder-scope defect from the prior adversarial review pass. createSession non-default-profile branch used the pickers stale unscoped ProviderProfile instead of re-resolving against cwd-scoped profilePreferences. Extracted resolvePickedProfile in agent-profile-picker.ts so both the default and non-default branches share the re-resolution and it is unit-testable outside the activate closure. Chose to abort session creation with an error message when the picked id is absent from the cwd-scoped set, rather than fall back to the primary or the stale profile, since starting a session against a definition the user did not choose is worse than a clear retryable failure. Added 4 tests to test/agent-profile-picker.test.ts: folder-override re-resolution of an explicit non-default pick, the not-in-cwd-scope failure using a custom profile that only exists at a higher settings scope, the default-row passthrough, and the CLI-own-auth passthrough. Confirmed the tests fail against pre-fix code by stashing the src changes and re-running, then restored. Verified vitest run test/agent-profile-picker.test.ts 10 passed, pnpm typecheck clean, pnpm build clean, pnpm -r test 299 extension and 783 webview and full workspace green. Scope held to packages/extension only. Committed on task-31-ui at 9704db0. Left AC checkboxes and status untouched per instructions.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Finalization pass. Merged to main at 70d303a. Checked AC1, AC2, AC3, AC4, AC7, AC8 against test evidence: packages/extension/test/agent-profile-picker.test.ts, 10 tests passing, and the extension suite at 299 passed (up from 295, exactly the 4 tests added by the folder-scope fix). AC7 checked because newSessionInProject calls the same createSession function, so no separate code path can diverge.

Left UNCHECKED, deliberately, because the finalization guide forbids checking an AC from code presence or a hand-trace alone: AC5 (nothing written to settings.json) is supported only by two independent audits finding no configuration.update call in the new path, with no test asserting the absence; AC6 (the session records the picked profile so a restart re-resolves it) is supported only by the adversarial reviewer tracing sessionProfiles.set into disk-backed globalState and back out through chat-panel.ts:263,532, with no test exercising it. Both would be closed by two small tests: one asserting the vscode stub records no configuration.update during a profiled createSession, one round-tripping sessionProfiles.set/resolve. Task stays In Progress until then.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Added the two tests the finalization pass asked for, on branch test-31.5-ac5-ac6 (from main at 6509af7), commit 48de2e6. Scope held to packages/extension/test/, no src changes.

AC5: extended test/vscode-stub.ts workspace.getConfiguration to return an update() that records into workspace.configUpdates. New test/profile-pick-settings-write.test.ts drives pickAgentAndProfile with an explicit non-default profile pick and with the default row, then resolvePickedProfile, and asserts workspace.configUpdates stays empty. Proved the negative assertion is live: temporarily added a stray config update inside resolvePickedProfile in src/agent-profile-picker.ts, reran, watched the test fail with the recorded update in the diff, then reverted (git diff on src is now empty).

AC6: new test/session-profiles-restart.test.ts round-trips SessionProfiles.set/get across a second instance over the same backing store (simulated restart), confirms get returns the same id, resolves it to a profile definition via resolveProfileDefinitions, and covers the case where the recorded id is not in current settings (resolves to undefined).

Limitation: extension.ts createSession and the SessionProfileAccess.resolve closure passed to ChatPanels are unexported inline closures in activate(); could not drive them directly without an export seam, which was out of scope. Tests exercise the same exported primitives those closures call instead.

Verified: pnpm --filter vsagent exec vitest run gives 303 passed across 22 files, up from 299 baseline (the 4 new tests), no regressions. Needed to build @vsagent/protocol, @vsagent/session-view, @vsagent/webview first since this worktree had no prior dist output.

Left AC checkboxes and task status untouched per instructions, for review.

[5f0c0403-87b4-4294-82f2-a75901c026b3] AC5 checked. packages/extension/test/profile-pick-settings-write.test.ts drives pickAgentAndProfile and resolvePickedProfile for both an explicit non-default pick and the default row, asserting the vscode stub records no configuration update. The negative assertion was proven to bite: temporarily adding a getConfiguration().update() call inside resolvePickedProfile made it fail, and the src diff is empty again afterwards. Verified independently: git diff main..test-31.5-ac5-ac6 touches only test files, extension suite 303 passed, up from 299 by exactly the 4 added tests.

AC6 still NOT checked. packages/extension/test/session-profiles-restart.test.ts proves the second half of the criterion - a recorded id round-trips through a persisting store into a fresh SessionProfiles instance and re-resolves to the same definition, with the missing-id case covered - but not the first half, that createSession records the PICKED profile rather than the settings primary. That single line is the thing the original defect was about, and it remains covered only by the adversarial reviewer hand-trace. It cannot be tested without exporting a seam from the activate() closure, which was deliberately out of scope for a test-only brief.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Reconciled with TASK-53/TASK-44: AC2 now reflects the requested CLI-first default; AC4 includes configured environment credentials. Reopened AC3 because the CLI-auth row has no model display; AC6 remains unchecked because the creation closure is not exercised by the store-primitive tests. Retained In Progress and existing assignee; this is a metadata audit, not an implementation claim. Fresh direct Vitest run: agent-profile-picker 12 + session-profiles-restart 2 = 14 passing. The pnpm wrapper attempted dependency reinstall and aborted for no TTY; direct existing Vitest binary ran successfully without reinstalling dependencies.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: closed by owner decision with AC3 and AC6 unticked; both moved to a follow-up task. Tests for AC5 and AC6 primitives are on main (profile-pick-settings-write, session-profiles-restart).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-08-31 00:22
---
session: 5f0c0403-87b4-4294-82f2-a75901c026b3
starting: delegating implementation of the creation-time profile pick in packages/extension
---

created: 2026-09-02 03:34
---
session: 5f0c0403-87b4-4294-82f2-a75901c026b3
starting: adding AC5/AC6 tests for TASK-31.5 on branch test-31.5-ac5-ac6
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Shared agent/profile picker for all session-creation paths: CLI existing auth is the default, configured profiles are explicit choices, missing credentials prompt and store in SecretStorage, the pick is per-session and never written to settings. Merged as 70d303a; agent-profile-picker 12 tests, restart and settings-write tests on main. AC3 (model on the CLI-auth row) and AC6 (creation-path test) are not met and are tracked in the follow-up task.
<!-- SECTION:FINAL_SUMMARY:END -->

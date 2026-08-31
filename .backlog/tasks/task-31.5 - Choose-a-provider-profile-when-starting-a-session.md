---
id: TASK-31.5
title: Choose a provider profile when starting a session
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-31 00:01'
updated_date: '2026-08-31 00:38'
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

Code lives on branch task-31-ui, commit 3ba6d21, NOT on main. AC6 is the open gap: sessionProfiles.set recording the picked profile has no unit test, since createSession is a closure inside activate() with no exported seam. Notes restored from the branch after a git reset --hard on main discarded them.
<!-- SECTION:NOTES:END -->

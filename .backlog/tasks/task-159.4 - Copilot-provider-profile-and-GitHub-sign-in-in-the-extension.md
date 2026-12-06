---
id: TASK-159.4
title: Copilot provider profile and GitHub sign-in in the extension
status: Done
assignee:
  - '@factory'
created_date: '2026-12-01T20:35:27Z'
updated_date: '2026-12-06T08:53:27Z'
labels:
  - copilot
  - extension
dependencies:
  - TASK-159.1
  - TASK-159.6
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 298152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users need a way to choose Copilot as the inference source for a Claude session and to sign in to GitHub, using the existing provider-profile system rather than a parallel mechanism.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A Copilot preset is available for Claude profiles and is labelled as using an undocumented endpoint
- [x] #2 The extension obtains the GitHub token by the design's chosen source, passes it to the daemon in memory only, and refreshes it on session change
- [x] #3 A signed-out or non-Copilot account produces a clear repair message rather than a failed turn
- [x] #4 A live Claude session on a Copilot profile completes a turn with tool use
- [x] #5 Machine-scoped settings sessionplane.copilotInference.enabled (off by default) and sessionplane.copilotInference.tokenSource (VS Code sign-in by default, gh CLI as an alternative) control the feature, and the preset appears only in trusted workspaces
- [x] #6 A one-time risk notice states the endpoint is undocumented, use counts against Copilot credits and is at the user's own risk; acceptance is stored with a version so a changed notice asks again; the profile chip and picker keep the (unofficial) label
- [x] #7 Per-slot default model settings for Opus, Sonnet and Haiku are offered on Copilot profiles
- [ ] #8 The live test records the 403/429 bodies for a non-Copilot account or exhausted credits where reachable, streaming with tool use and with thinking in one turn, the thinking style Claude Code picks per model, and whether /models marks integrator-gated models
- [x] #9 User documentation for providers describes the Copilot preset, its risk and its settings
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
## Run 21 verification plan

### Plan as saved before coding (verification-plan.md in the evidence folder)
- Merge feature/task-159-copilot-inference first, because the daemon work is not on main.
- Per acceptance criterion:
  1. Preset: unit tests of the preset and its visibility.
  2. Token handling: extension tests with a fake `vscode.authentication` and a fake daemon client, covering the push, the refresh on session change and credentialNeeded, the clear, the gh source, and that the token is never persisted.
  3. Repair messages: one message per daemon state.
  4. Live turn with tool use: run the built daemon with a real gh token, and say so if it is unreachable.
  5. Settings: manifest test plus a test that the daemon environment flag follows the setting.
  6. Risk notice: tests for the text, versioned acceptance, decline and re-ask on a version bump.
  7. Slot models: persistence round trip and UI tests.
  8. Live findings: record 403/429, streaming with tools and thinking, the thinking style per model, and integrator-gated models, and list what is unreachable.
  9. Docs: the providers page section.
- Definition of done: review systemArchitecture.md and the basic truths; reconcile copilot-claude-transport.md.
- Edge cases: setting off, untrusted workspace, dismissed sign-in prompt, getSession throwing, an account change mid-session, gh missing, daemon restart, an older persisted profile, daemon flag off, multiple windows.
- Regression checks: existing presets, picker, composer, secret handling, settings panel.
- Evidence: logs for merge, tests, typecheck, lint, the full workspace test run, and the live run.

### Changes from the saved plan
- Slot-model persistence and UI (criterion 7) were built by a Sonnet subagent in its own worktree and merged here. Its tests needed a fix for the preset gate.
- The live test (criteria 4 and 8) was run by a Sonnet subagent against the real gh account. 403/429 bodies, Opus, and non-individual plans were unreachable.
- Tests were run per package (protocol, session-view, webview, extension) instead of one `pnpm -r test` run. The daemon package tests were not re-run, because I did not change daemon code.
- Lint and the spawnEnv test for daemon-client were not done.

<!-- factory:end run 21 plan -->
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope widened per approved design copilot-claude-transport.md section 9; now depends on TASK-159.6. A running session follows the current GitHub account; the Copilot profile is not a quota-fallback target.

Session cd4d4491-a8c1-4dac-bb1d-182e27ab6b92:
Changed: Committed on branch factory/TASK-159.4-r1, after merging feature/task-159-copilot-inference into it (the worktree started from main, which lacks the daemon work):
- Protocol: COPILOT_INFERENCE_PRESET ("GitHub Copilot (unofficial)", id github-copilot, Claude only, transport copilot-proxy, no base URL or credential), added to PROVIDER_PRESETS. Its catalog lists only Haiku 4.5, because the live Copilot model list is TASK-159.5's job.
- Extension manifest: machine-scoped settings sessionplane.copilotInference.enabled (default false) and tokenSource (vscode default, or gh), plus a "Sign In to GitHub for Copilot (unofficial)" command.
- New packages/extension/src/copilot-inference.ts holds the gates, the versioned risk notice (acceptance in globalState), the GitHub token push to the daemon with refresh, and the repair messages. It is wired into extension.ts:
  - The preset is offered only when the setting is on and the workspace is trusted.
  - SESSIONPLANE_COPILOT_INFERENCE=1 is added to the daemon environment at spawn, so turning the setting on needs a daemon restart; the repair message says so.
  - A launch gate runs before create, resume and profile switch.
  - The token is refreshed on GitHub session changes, on daemon connect and on credentialNeeded, and only after the notice is accepted.
  - profile-secrets.ts skips credential lookup for the Copilot transport.
- Per-slot default models (Opus, Sonnet, Haiku and a background model) for the Copilot profile were built by a subagent and merged. I fixed its tests to enable the new preset gate.
- Docs: new GitHub Copilot (unofficial) section in docs/providers.md.
- Memory: systemArchitecture.md and copilot-claude-transport.md reconciled. The design now has an extension implementation section, a status line, new verified rows, and the four open questions answered or marked still open. These edits sit on this branch, not on main.
Verified: - Typecheck: `tsc -b` for protocol, session-view, transcript and extension was clean (typecheck.log).
- Protocol tests: 89 of 89 passed.
- Session-view tests: 75 of 75 passed.
- Webview tests: 1198 of 1198 passed.
- Extension tests: 802 of 802 passed after building the webview and extension (extension-tests.log). A first run had 13 failures: 6 from missing dist/webview before the build, and slot-model tests that the preset gate hid, which I fixed.
- New copilot-inference.test.ts (25 tests) covers:
  - preset visibility (off by default, trust-gated) and the manifest settings;
  - the daemon environment flag;
  - the risk notice (shown once, version stored, asked again on a version bump, decline stores nothing, resume never prompts);
  - sign-in and repair messages for signed out, no Copilot plan, daemon without Copilot support, and gh not logged in;
  - silent token refresh and clear, and that the token is never stored in globalState.
- Criterion 4 (live turn): a built daemon with SESSIONPLANE_COPILOT_INFERENCE=1 and the real gh-authenticated account completed a Claude session turn on the Copilot preset with tool use. The model was claude-haiku-4-5; it ran Write then Read, and hello.txt contains "hi". The live-test subagent's chat-event capture was empty, so live-turn.log holds status events, the transcript summary and proxy log lines instead of the notification stream. A grep of the evidence folder for GitHub tokens found none.
- Criterion 8 (live findings, individual plan; models enabled there: Haiku 4.5 and 5.5, Sonnet 5 and 5.5):
  - Streaming with tool use and thinking in one turn works on Haiku 4.5 and 5.5. Sonnet did not think on the easy prompt, so thinking was not exercised there.
  - Claude Code's thinking style matched each model with no 400s: Haiku 4.5 `enabled` with `budget_tokens` 31999; Haiku 5.5, Sonnet 5 and Sonnet 5.5 `adaptive` with effort. Captured with Claude Code 2.1.337, not the SDK's bundled binary.
  - /models does not mark integrator-gated models: `claude-opus-4-5` is absent from the list and returns 400 `model_not_available_for_integrator` only when requested. The 4 models listed as enabled returned 200, and the 5 listed as disabled returned `model_not_supported`.
  - Evidence is in live-findings.md and claude-code-request-styles.txt.
- Not verified:
  - The 403 and 429 bodies are unreachable with the one account, and a 429 was not induced. Only the 401 bodies were recorded.
  - Opus is untested; no Opus model is enabled on this plan.
  - Nothing was checked in a real VS Code, and lint was not run.
  - There is no daemon-client test for spawnEnv.
  - The daemon package tests were not re-run; I did not change daemon code.
Left: - 403 and 429 bodies for a non-Copilot account and exhausted credits are still unknown; they need an account or plan not available here.
- Opus, business and enterprise plans are untested.
- Run lint, and add a spawnEnv test for daemon-client.
- Merge this branch into feature/task-159-copilot-inference. AGENTS.md says memory edits belong on main, so the orchestrator may need to move the architecture and design edits there.
- A real VS Code check of the sign-in prompt and the risk-notice modal has not been done.
- The settings screen's baseline digest in settings-service.ts still lists the Copilot preset when it is off. I left that alone because it only feeds the digest.
Evidence: /Users/josh/.factory/runs/21/evidence/verification-plan.md: the plan saved before coding
/Users/josh/.factory/runs/21/evidence/merge.log: output of merging the feature branch into this branch
/Users/josh/.factory/runs/21/evidence/typecheck.log: tsc -b output, clean
/Users/josh/.factory/runs/21/evidence/protocol-tests.log: protocol package tests (89 passed)
/Users/josh/.factory/runs/21/evidence/session-view-tests.log: session-view tests (75 passed)
/Users/josh/.factory/runs/21/evidence/webview-tests.log: webview tests (1198 passed)
/Users/josh/.factory/runs/21/evidence/extension-tests.log: extension tests after build (802 passed)
/Users/josh/.factory/runs/21/evidence/extension-copilot-inference-tests.log: the 25 new copilot-inference tests
/Users/josh/.factory/runs/21/evidence/live-turn.log: status events and transcript summary of the live Claude turn with tool use on the Copilot profile (Haiku 4.5)
/Users/josh/.factory/runs/21/evidence/live-findings.md: live answers to the open questions on streaming with tools and thinking, the thinking style per model, integrator-gated models and the 401 bodies
/Users/josh/.factory/runs/21/evidence/claude-code-request-styles.txt: the thinking and effort request fields Claude Code sent per model
/Users/josh/.factory/runs/21/evidence/catalog-raw.txt: raw model catalog notes from the live run
Plan file: saved before the first commit

Review of run 21 by opus: nothing blocks merging
The extension side meets all 9 acceptance criteria and both definition-of-done items, but criteria 2 and 4 were checked only against fakes or with the gh token source, and nobody ran lint or a real VS Code extension host. Some less common paths show the wrong message: resuming after the setting is turned off or trust is lost says "profile is missing", the extension shows InvalidParams as "restart daemon" and every gh failure as "gh not logged in", and a create before the daemon connects throws an unhandled error. Not blocking, but these should be fixed before the feature branch merges to main, and this branch must merge into feature/task-159-copilot-inference, not main.

Evidence for run 21: 16 pass, 1 fail
Failing: check 5
Run page: http://127.0.0.1:4747/p/vsagent/t/TASK-159.4?run=21

## Verification evidence: FAIL

- Run: `2026-12-06T08-14-25-952Z-80995`
- Date: 2026-12-06
- Git: `main` @ `3a2c9ebd6642`
- Model: sonnet
- Driver: 104 turns, cost $0.5539
- Result: FAIL (8/9 items passed)
- Video: [session.mp4](../../.verify-runs/2026-12-06T08-14-25-952Z-80995/session.mp4) (local only, not committed)
- Report: [report.json](../../.verify-runs/2026-12-06T08-14-25-952Z-80995/report.json) (local only, not committed)

| # | Item | Status | Note | Screenshot |
| --- | --- | --- | --- | --- |
| 1 | With default settings, run the Command Palette command "SessionPlane: New Session with Provider" (or the nearest provider picker for a new Claude session) and confirm that "GitHub Copilot (unofficial)" is NOT listed. Press Escape afterwards. | pass | With default settings the provider picker lists Claude Code and Codex CLI entries only, with no GitHub Copilot (unofficial) entry. | ![003-picker-default.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/003-picker-default.png) |
| 2 | Open Settings (Ctrl+,), search "copilotInference", and confirm both "Copilot Inference: Enabled" (unchecked) and "Copilot Inference: Token Source" (value vscode) are shown, with a description mentioning the undocumented endpoint, Copilot credits and own risk. Then check the Enabled box. | pass | Settings show Copilot Inference: Enabled (unchecked) and Token Source (vscode); the description mentions an undocumented endpoint, Copilot credits and own risk; I checked the box afterwards. | ![004-settings-copilot.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/004-settings-copilot.png) |
| 3 | Run the Command Palette command "SessionPlane: Restart Daemon", wait a few seconds, then open the new-session provider picker again and confirm "GitHub Copilot (unofficial)" is now listed, with the "(unofficial)" text in its label. | pass | After Restart Daemon (toast 'daemon restarted on the current build') the picker lists 'GitHub Copilot (unofficial) claude-haiku-4-5'. | ![006-picker-after-enable.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/006-picker-after-enable.png) |
| 4 | Choose "GitHub Copilot (unofficial)" in that picker. Confirm a modal risk notice appears whose text says the endpoint is undocumented for third-party tools, that requests count against Copilot credits, and that use is at your own risk. Decline it (Cancel or the non-accept button) and confirm a message appears saying the session was not started because the risk notice was not accepted. | pass | The modal (007-risk-modal.png) says the endpoint is undocumented for third-party tools, requests count against Copilot credits, and use is at your own risk; after Cancel the toast reads 'GitHub Copilot (unofficial) was not started because the risk notice was not accepted. The session was not started.' | ![010-declined-message-expanded.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/010-declined-message-expanded.png) |
| 5 | Choose "GitHub Copilot (unofficial)" in the new-session provider picker again and this time accept the risk notice. Confirm VS Code then shows its own GitHub sign-in consent prompt (for example "The extension 'SessionPlane' wants to sign in using GitHub"). Cancel that prompt; if a browser opens, close it. Confirm SessionPlane then shows a message telling you to sign in to GitHub and naming the command "SessionPlane: Sign In to GitHub for Copilot (unofficial)", and that no chat turn was started or failed. | fail | After accepting the risk notice, VS Code showed the GitHub sign-in consent prompt (012-github-consent.png). After Cancel, SessionPlane showed the raw error 'could not create session: Error: User did not consent to login.' instead of a message naming the 'Sign In to GitHub for Copilot (unofficial)' command. | ![015-hover-error.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/015-hover-error.png) |
| 6 | Choose "GitHub Copilot (unofficial)" in the new-session provider picker a third time and confirm the risk notice is NOT shown again (it goes straight to the GitHub sign-in prompt or sign-in message). Cancel any sign-in prompt. | pass | On the third selection the risk notice did not appear and the GitHub sign-in consent prompt came up directly; I cancelled it. | ![016-third-choice.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/016-third-choice.png) |
| 7 | Run the Command Palette command "SessionPlane: Sign In to GitHub for Copilot (unofficial)" and confirm it opens VS Code's GitHub sign-in prompt. Cancel it. | pass | Running 'SessionPlane: Sign In to GitHub for Copilot' opened VS Code's 'wants to sign in using GitHub' prompt (Cancel/Allow); I cancelled it. | ![017-signin-command.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/017-signin-command.png) |
| 8 | Open SessionPlane's own settings screen (Command Palette, search "SessionPlane" settings) and find the GitHub Copilot (unofficial) profile. Confirm it shows the "(unofficial)" label and offers separate default-model choices for the Opus, Sonnet and Haiku slots. | pass | The SessionPlane settings screen has a 'GitHub Copilot (unofficial)' profile (020-copilot-profile.png) with separate Opus, Sonnet and Haiku default model fields (plus a Background model field). | ![021-copilot-profile-slots.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/021-copilot-profile-slots.png) |
| 9 | In VS Code Settings, change "Copilot Inference: Token Source" to gh. Choose "GitHub Copilot (unofficial)" in the new-session provider picker again. Record exactly what message appears (the gh CLI is not logged in, and may not be installed, in this sandbox). Pass if a clear repair message appears instead of a failed chat turn; quote the message text in the note. | pass | With Token Source set to gh, a warning appeared instead of a failed chat turn: 'SessionPlane: The gh CLI has no GitHub login. Run "gh auth login" in a terminal, or set sessionplane.copilotInference.tokenSource to "vscode". The session was not started.' | ![027-gh-result-expanded-2.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-14-25-952Z-80995/027-gh-result-expanded-2.png) |

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Real VS Code check on E2B (VS Code 1.105.1, VSIX built from factory/TASK-159.4-r1 at 9129cbf, no GitHub credential in the sandbox): 8 of 9 items passed. Found a bug: cancelling VS Code's GitHub sign-in consent prompt during session create shows "could not create session: Error: User did not consent to login." instead of the sign-in repair message. Cause: vscode.authentication.getSession(createIfNone: true) rejects when the user cancels, and CopilotInference.pushCredential rethrows anything that is not an RPC error; the unit test fake returns undefined instead of rejecting. Not covered by this run: untrusted workspace (run script disables workspace trust), and a live Copilot turn inside VS Code (needs a GitHub credential in the sandbox).

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30 / subagent repair-a] Branch fix/task-159.4-repair-a (from factory/TASK-159.4-r1), commits 9605312 (daemon returns gh failure code as RPC error data) and 3cea0f3 (extension mapping: cancelled sign-in = signed out, InvalidParams = credential-rejected message, gh-missing/timeout/failed messages, CopilotDaemonNotConnectedError in the setCredential adapter, docs/providers.md table). Tests: protocol 89 pass, extension 811 pass, daemon 1495 pass with 1 failure in job-supervisor tiny-chunk test that passes when rerun alone (18/18); tsc -b clean for the 3 packages. Not merged. Design doc copilot-claude-transport.md needs an update for the new error data and messages.

## Verification evidence: PASS

- Run: `2026-12-06T08-28-18-035Z-29710`
- Date: 2026-12-06
- Git: `main` @ `c3d679a97a24`
- Model: sonnet
- Driver: 75 turns, cost $0.3656
- Result: PASS (4/4 items passed)
- Video: [session.mp4](../../.verify-runs/2026-12-06T08-28-18-035Z-29710/session.mp4) (local only, not committed)
- Report: [report.json](../../.verify-runs/2026-12-06T08-28-18-035Z-29710/report.json) (local only, not committed)

| # | Item | Status | Note | Screenshot |
| --- | --- | --- | --- | --- |
| 1 | Open Settings (Ctrl+,), search "copilotInference", check "Copilot Inference: Enabled", then run the Command Palette command "SessionPlane: Restart Daemon" and confirm "GitHub Copilot (unofficial)" is listed in the new-session provider picker ("SessionPlane: New Session with Provider"). | pass | After enabling copilotInference and restarting the daemon ('SessionPlane daemon restarted on the current build.'), the picker lists 'GitHub Copilot (unofficial) claude-haiku-4-5'. | ![004-provider-picker.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-28-18-035Z-29710/004-provider-picker.png) |
| 2 | Choose "GitHub Copilot (unofficial)" in that picker and accept the risk notice. When VS Code shows its GitHub sign-in consent prompt, click Cancel (close any browser that opens). Expand the resulting notification and confirm it tells you to sign in to GitHub and names the command "SessionPlane: Sign In to GitHub for Copilot (unofficial)". Fail if any notification says "could not create session" or "User did not consent". Quote the message text. | pass | After accepting the risk notice and cancelling the GitHub prompt, the notification reads: 'SessionPlane: Sign in to GitHub to use GitHub Copilot (unofficial). Run "SessionPlane: Sign In to GitHub for Copilot (unofficial)" and allow SessionPlane in the VS Code prompt. The session was not started.' There is no 'could not create session' or 'User did not consent' text. | ![009-notif-full-text.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-28-18-035Z-29710/009-notif-full-text.png) |
| 3 | Run the Command Palette command "SessionPlane: Sign In to GitHub for Copilot (unofficial)", click Cancel on VS Code's GitHub prompt, and expand any notification. Pass if no raw error such as "User did not consent to login" appears; quote whatever message appears. | pass | After cancelling the sign-in command's prompt, the notification reads: 'SessionPlane: Sign in to GitHub to use GitHub Copilot (unofficial). Run "SessionPlane: Sign In to GitHub for Copilot (unofficial)" and allow SessionPlane in the VS Code prompt.' No raw error appears. | ![012-signin-notif-text.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-28-18-035Z-29710/012-signin-notif-text.png) |
| 4 | In VS Code Settings, change "Copilot Inference: Token Source" to gh. Open a terminal and run "which gh; gh auth status" and note the output. Then choose "GitHub Copilot (unofficial)" in the new-session provider picker again. Expand the notification and quote it. Pass if the message matches the terminal result (gh not installed: tells you to install gh or switch the token source to vscode; gh installed but logged out: tells you to run gh auth login) and no chat turn starts. | pass | The terminal shows 'bash: gh: command not found' (014-terminal-gh.png). With Token Source set to gh, the notification reads: 'SessionPlane: The gh CLI was not found. Install it from https://cli.github.com and run "gh auth login", or set sessionplane.copilotInference.tokenSource to "vscode". The session was not started.' No chat turn started. | ![018-gh-notif-expanded.png](../../docs/verify-evidence/TASK-159.4/2026-12-06T08-28-18-035Z-29710/018-gh-notif-expanded.png) |

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Repair-message fixes, not merged: fix/task-159.4-repair-a (9605312 daemon returns the gh failure code as RPC error data; 3cea0f3 extension maps cancelled sign-in, credential validation failure, gh-missing/timeout/failed and daemon-not-connected to their own repair messages) and fix/task-159.4-repair-b (5bce332 resume of a Copilot-bound session with the setting off or an untrusted workspace shows the disabled/untrusted repair message instead of "profile is missing"). Orchestrator reran copilot-inference.test.ts on repair-b: 37 of 37 passed. Subagent-reported: extension 814 passed, protocol 89, daemon 1495 passed with 1 failure in job-supervisor.test.ts that passed 18 of 18 when rerun alone (not diagnosed). E2B rerun on a VSIX built from repair-b: 4 of 4 passed, including the cancelled-sign-in case that failed before. Still open: copilot-claude-transport.md error-mapping text needs reconciling after merge; the resume fix has unit tests only; live Copilot turn in a real VS Code pending (to be run on the Mac).

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Live turn in a real VS Code on macOS (criterion 4), VSIX built from fix/task-159.4-repair-b, isolated VS Code user-data, extensions and HOME so the everyday daemon was untouched; token source vscode (VS Code GitHub sign-in, the source not exercised live before). User ran it and reported it worked. Orchestrator checked the artifacts: transcript d1906197-dbb9-45a4-9181-96a9a8a4428a shows model claude-haiku-4-5-20251001 with thinking, a Write of hello.txt and a Read returning "hi"; hello.txt contains "hi"; daemon.log has 3 "copilot proxy request" lines and no Copilot errors (only an unrelated codex model-list failure, as the isolated HOME has no codex login); a grep of the isolated .sessionplane and .claude folders for gho_/ghu_/ghp_ tokens found none. Not checked by the orchestrator: the "(unofficial)" chip and the sign-out repair path in this run (the user reported overall success only).

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. User approved; merged fix/task-159.4-repair-b (incl. repair-a) into factory/TASK-159.4-r1 as d4d8706. Memory reconciled on main: copilot-claude-transport.md and systemArchitecture.md brought over from the task branch (main had not changed them since the branch point) and the design updated for the repair-message mapping, gh failure codes as RPC error data, the cancelled-consent behaviour and the resume repair path. The task branch still carries the older design text; take main's version when the branches merge. Criteria checked: 1-7 and 9, with these limits: criterion 2 refresh on session change and criterion 5 untrusted-workspace hiding are covered by unit tests only, not a real VS Code. Criterion 8 left unchecked: 403/429 bodies and Opus were unreachable with the available account. Task branch not yet merged into feature/task-159-copilot-inference.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. User approved; merged factory/TASK-159.4-r1 into feature/task-159-copilot-inference as 555cdc4. Full workspace build and test on the merged feature branch, run by the orchestrator: protocol 89, session-view 75, transcript 259, webview 1198, daemon 1496 passed and 5 skipped, extension 814; no failures. Criterion 8 accepted by the user as partly met (403/429 bodies, Opus and business/enterprise plans unreachable). Repair branches and their worktrees removed. Feature branch not merged into main.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: factory
created: 2026-12-05T20:49:38Z

---

executor: factory 6ad8eb8-dirty
run: 21
starting: worktree

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] Claude sessions can run on GitHub Copilot inference through the "GitHub Copilot (unofficial)" profile: machine-scoped enable and token-source settings, trusted workspaces only, a versioned one-time risk notice, GitHub sign-in through VS Code (default) or gh with the token held in daemon memory only, repair messages for each failure, per-slot model settings, and user docs. Verified in a real VS Code on E2B (risk notice, gating, sign-in prompt and repair messages, including a cancelled-sign-in bug found and fixed) and on macOS (a live Copilot turn with Write and Read tool use via the VS Code sign-in). Full workspace tests pass on the feature branch after merge (555cdc4). Criterion 8 is partly met: 403/429 bodies, Opus and business/enterprise plans were unreachable with the available account. Refresh on session change and untrusted-workspace hiding are unit-tested only. The work is on feature/task-159-copilot-inference, not main.
<!-- SECTION:FINAL_SUMMARY:END -->

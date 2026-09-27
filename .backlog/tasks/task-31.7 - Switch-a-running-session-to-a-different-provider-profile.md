---
id: TASK-31.7
title: Switch a running session to a different provider profile
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-31 00:02'
updated_date: '2026-09-27 02:29'
labels: []
dependencies:
  - TASK-31.4
  - TASK-31.5
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Once a session is running, the only thing that can move it to another provider is the automatic quota fallback. A user who wants to move a live session onto a different endpoint has to start a new session and lose the conversation.

Add a profile picker to the composer toolbar beside the existing model and permissions selects (packages/webview/src/ComposerToolbar.tsx:169), wired through a new profiles.set RPC that mirrors models.set. Unlike a model change, a profile change cannot apply to the next turn on the same runner: base URL and credential are process environment, so the runner has to be stopped and reattached. The picker is therefore disabled while the session is running.

Daemon-side this is mostly a refactor before it is a feature. handleQuotaFailure in packages/daemon/src/server.ts already performs the whole switch - in-flight guard, runnerEpoch bump, ProfileSwitchRecord, profileFallbackStore write, chain index move, stop, attach, replay of the buffered turn - and everything from the history record onward is common to both callers.

Design, including the three decisions the manual path faces that the quota path does not (which model the new runner starts on, what happens to the fallback chain, and switching to unprofiled): _memory/knowledgeBase/designs/session-profile-selection.md (live switch section).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The composer toolbar offers the profiles serving the session agent plus an unprofiled row, with the current one selected
- [ ] #2 Selecting a profile stops the runner and reattaches it under the new endpoint, credential and model, keeping the conversation
- [ ] #3 The picker is disabled while the session is running, with a tooltip saying why, and a manual switch requested during an in-flight quota switch is refused rather than queued
- [ ] #4 The switch is recorded in profileHistory as user-initiated, distinguishable from a quota fallback
- [ ] #5 The new runner keeps the running model when the target catalog has a canonical equivalent, and otherwise starts on the target primary model, saying which in the recorded detail
- [ ] #6 After the switch the fallback chain is the chosen profile followed by the configured fallbacks minus that profile, in configured order
- [ ] #7 Switching to the unprofiled row clears the chain and reattaches on the CLI existing auth
- [ ] #8 The extension updates its stored session-to-profile mapping so a restart re-resolves the profile switched to, not the one created with
- [ ] #9 The shared switch path is extracted from handleQuotaFailure with the existing fallback tests still passing unchanged
- [ ] #10 No secret is written to the profile fallback store or any log line
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Brief A (protocol + daemon, worktree): extract switchProfile(sessionId, entry, statusDetail) from handleQuotaFailure with existing fallback tests unchanged; add profiles.set RPC beside models.set; manual path installs chain [chosen, ...configured fallbacks minus chosen], translates model by canonical else target primaryModel with statusDetail saying which; unprofiled clears chain and reattaches under UNCONFIGURED; refuse while running or during in-flight quota switch; history record marked user-initiated; no secrets persisted or logged. (AC2-7, AC9, AC10 daemon side)
2. Brief B (webview only, parallel with A): profile <select> in ComposerPickers beside model/permissions, fed by host message {type:profiles}, posts {type:setProfile}; disabled unless idle with tooltip; detail line shows resulting model; check toolbar at narrow widths. (AC1, AC3 UI)
3. Brief C (extension, after A merges): push profiles list per session agent plus unprofiled row, handle setProfile by resolving profile/secret/fallbacks and calling profiles.set, update sessionProfiles on success. (AC1, AC8)
4. Orchestrator: merge, full build + pnpm -r test, adversarial review, reconcile session-profile-selection.md and systemArchitecture.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[89d2fc44-9323-4cbc-9aa8-a2bacc1bb991] TASK-46 (explicit stop/restart of a session runner) needs the same extraction this task lists as AC #9: the shared stop-and-reattach path inside handleQuotaFailure. Whichever task is picked up first should do the extraction; the other builds on it. Do not extract it twice.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / webview-brief] Implemented the webview half only: bridge.ts ComposerProfileOption type and the profiles/setProfile message contract (host to webview type profiles with profiles and currentProfileId; webview to host type setProfile with profileId); a profile select id=profile-select in ComposerPickers (ComposerToolbar.tsx) mirroring the model select, hidden unless a real non-unprofiled profile exists, disabled unless the session is idle with a tooltip explaining the restart, with optimistic selection that re-syncs and reverts on a fresh profiles message; App.tsx wiring (state, session-switch reset, message handler, postMessage callback); style.css text-overflow ellipsis on toolbar-pickers select for the third picker at narrow widths. 11 new tests plus the 26 existing composer-toolbar tests pass unchanged (37 of 37); full webview suite 903 of 903; tsc noEmit clean. Did not touch packages/extension (host side, separate brief) or packages/daemon/protocol. Commits on branch worktree-agent-ae622455eb59a1a34: 04666ca (message contract and picker), 5c373ff (tests and CSS).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 02:20
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: delegating TASK-31.7 in three briefs (daemon+protocol, webview picker, extension wiring); cross-agent switching split out to TASK-31.8
---
<!-- COMMENTS:END -->

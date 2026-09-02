---
id: TASK-31.6
title: Show the active provider profile in the session UI
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-31 00:02'
updated_date: '2026-09-02 03:34'
labels: []
dependencies:
  - TASK-31.3
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 63000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session profile is invisible in the UI. SessionHeader.tsx:146-198 shows model, context, elapsed time, changes, cost and branch, but nothing about which endpoint the session is running against, so a user cannot tell an OpenRouter session from a subscription one, and an automatic quota fallback is only discoverable by reading the daemon log.

Session.activeProfileId and Session.profileHistory already exist in packages/protocol/src/types.ts:152-171 and the daemon already merges them onto every published session record (server.ts:905). Nothing in the webview reads either field, so this is wiring rather than new plumbing.

Design: _memory/knowledgeBase/designs/session-profile-selection.md (showing the active profile).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The session header shows the active profile display name next to the model tag
- [x] #2 The chip is hidden for a session with no profile rather than showing a placeholder
- [x] #3 The chip tooltip carries the most recent profileHistory entry, so a quota fallback is discoverable without reading the daemon log
- [ ] #4 A session restored after a daemon restart still shows its profile, from the persisted fallback store
- [x] #5 Tests cover a profiled session, an unprofiled session, and a session that switched profile at least once
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[5f0c0403-87b4-4294-82f2-a75901c026b3] Implemented on branch task-31-ui, commit 30eeefe (not on main). packages/webview only: SessionHeader.tsx gains a .metric-profile chip next to the model tag plus exported helpers profileDisplayName, latestProfileHistoryEntry, profileChipTitle; style.css gains dotted-underline styling matching the existing .metric-spend convention; test/session-header.test.tsx gains 6 tests. Reads session.activeProfileId and session.profileHistory, both already published by the daemon at server.ts:905 - no protocol or daemon change. Chip label resolves through presetById from @vsagent/protocol, falling back to the raw profile id for a user-defined profile matching no shipped preset, since no displayName field travels over the wire today; adding one would be a protocol change and was out of scope. Verified: webview 783/783, tsc --noEmit clean, and the orchestrator separately ran pnpm -r build clean and pnpm -r test at 1922 passed / 2 pre-existing skips / exit 0. AC4 (profile survives a daemon restart) is NOT verified end-to-end - only the published shape was tested, not a real restart - and remains the open gap. No ACs checked; finalization still pending. This note is a reconstruction: the original was destroyed by a git reset --hard during branch cleanup.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Adversarial review: webview side is clean, no logic defect in SessionHeader.tsx:190-197. AC4 (chip survives a daemon restart) is FALSE, but the cause is a daemon defect in the persisted fallback store, not this change. Routed to TASK-31.4, which has been reopened for it. AC4 stays unchecked here until that lands.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Finalization pass. Merged to main at 70d303a. Checked AC1, AC2, AC3, AC5 against packages/webview/test/session-header.test.tsx, 783 webview tests passing at merge time.

AC4 (a session restored after a daemon restart still shows its profile) left UNCHECKED. The daemon-side defect that made it false was fixed under TASK-31.4 and merged in the same commit, and both halves are tested independently - daemon persistence in provider-fallback-rpc.test.ts, rendering in session-header.test.tsx - but no test spans the two, so the end-to-end claim rests on two half-proofs. This is the exact assumption that was asserted and turned out false earlier in this session, so it needs one live daemon restart against a real session before being checked.

Note on the 2026-08-31 00:02 PDT suite run: 88 webview tests failed, all in sidebar-view.test.tsx, from the pre-existing midnight bug TASK-42. Proven unrelated to this work - the merge touches no sidebar code, and the identical files passed 20 minutes earlier before the clock crossed midnight.

[session] Added integration test in provider-fallback-rpc.test.ts on branch test-31.6-ac4-live-restart (commit 4ad9b66, worktree agent-a86f392895abf8102, not merged). Creates a session with a fallback chain that never falls back, writes a minimal real transcript so a restarted DaemonServer discovers it via disk scan (fake CapturingRunner writes none), restarts a second DaemonServer over the same dir, calls sessions.list over RPC to assert activeProfileId republishes as primary - closes the gap between the private-map restart test and the webview render test. Scans .vsagent for either fake secret too. Failing-first confirmed: reverting dafddee's persistence block breaks this test and the pre-existing restart test; restoring is green. Full suite 517 passed/2 skipped, baseline plus 1; two transient unrelated flakes passed clean on retry. NOT proven: real OS process restart - this is two DaemonServer instances in one process; true subprocess restart needs real credentials this suite cannot use. AC4 left unchecked, branch not merged.
<!-- SECTION:NOTES:END -->

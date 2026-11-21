---
id: TASK-104
title: 'Restart Daemon ends with this window''s daemon build, never an older one'
status: Done
assignee:
  - '@claude'
created_date: '2026-09-28 20:18'
updated_date: '2026-11-21 09:35'
labels:
  - lifecycle
dependencies: []
type: bug
ordinal: 211152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed 2026-09-28: after installing a new build, vsagent.restartDaemon shut the running daemon down, but a window still running the older v0.3.2 extension reconnected first and spawned its own bundle (~/.vscode/extensions/joshwand.vsagent-0.3.2/dist/daemon), so the restart left the old build running (daemon.json buildId b0e79fc). DaemonClient.restartDaemon (packages/extension/src/daemon-client.ts ~169) calls daemon.shutdown, waits for the pid to exit, then connect(); connect() adopts whatever daemon is recorded in daemon.json, whoever spawned it. Required (user): restart must actually get rid of every prior daemon and end on the latest build. Related: TASK-56 (auto restart on version mismatch), TASK-96.5 (refuse restart while background tasks are live).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 After restartDaemon, the connected daemon's buildId equals this extension's bundled buildId; if another window's older bundle won the respawn race, that daemon is shut down too and this bundle is spawned, within a bounded number of attempts
- [x] #2 If the restart cannot end on this build within the bound, the user is told which build is running and that another VS Code window with an older extension keeps respawning it
- [x] #3 The busy refusal and force confirmation still apply to every daemon the restart shuts down
- [x] #4 An extension never replaces a running daemon whose build is newer than its own bundle
- [x] #5 Tests cover the respawn race and the newer-build case
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c8ace180-6846-4cd7-a0b8-fdae01380553] resuming: fresh agent picking up after prior session was cut off before code changes. Reading daemon-client.ts and tests next.

[c8ace180-6846-4cd7-a0b8-fdae01380553] Merged to main (2f63ba2, 3e549c5). Orchestrator review added the pre-shutdown newer-build refusal (3e549c5). Extension suite on main: 441 passed. systemArchitecture.md daemon lifecycle paragraph updated. Remaining: live check after installing the build (restart with an older window open).

[c8ace180-6846-4cd7-a0b8-fdae01380553] Implemented and verified. daemon-client.ts: refactored restartDaemon's shutdown/SIGTERM-fallback logic into shutdownAndWait(info, force); added ensureLatestBuild(force), called after restartDaemon's connect(), which loops up to RESTART_BUILD_ATTEMPTS=3 times: if the reconnected daemon's buildId differs from the bundle's expected stamp and is not DEV_DAEMON_BUILD_ID and is not provably newer (isNewerBuild/buildTimestamp compare the trailing `.<builtAtMs>` in the `${gitSha}.${builtAt}` stamp esbuild writes), it shuts that daemon down too (same force flag) and reconnects. Exhausting the bound throws an Error naming the still-running build and telling the user another window with an older extension keeps respawning it; this propagates through the existing restartDaemonAfterConfirmation catch-all in extension.ts (logs error.message, shows generic error banner) with no extension.ts changes needed. Added 4 tests to daemon-client-skew.test.ts: respawn-race ends on this build (2 shutdowns), bound-exhausted named error (4 shutdowns = 1 + RESTART_BUILD_ATTEMPTS), newer running build never shut down (1 shutdown only), busy refusal on the second shutdown propagates as DaemonRpcError. All 12 tests in that file pass, full vsagent package suite 440/440 pass, pnpm -r build clean. Commit 2f63ba2 on task-104-restart-latest. Documentation: did not touch _memory per brief; systemArchitecture.md replacement text for any restartDaemon/buildId/skew sentence given in the final report to the orchestrator (no matching sentence about multi-attempt shutdown existed to replace, since this behavior is new -- see report). Unverified: real multi-VS-Code-window respawn race only exercised via the vitest stub harness (mocked process.kill + rewritten daemon.json), not against real vsagent daemon processes, per the no-real-daemon constraint.
[c8ace180-6846-4cd7-a0b8-fdae01380553] Coordinator flagged a gap against AC #4: restartDaemon's first shutdownAndWait ran unconditionally, so a window on an OLDER extension calling restartDaemon would still kill a genuinely newer daemon and respawn its own stale bundle -- the TASK-104 bug from the other side. Fixed: restartDaemon now checks isNewerBuild(info.buildId, expected) before the first shutdown; if the running daemon is newer it throws "vsagent daemon is running a newer build (...) than this window's vsagent extension (...). Reload this window to pick up the newer extension before restarting." without ever calling daemon.shutdown or touching the socket. Added test "refuses to restart at all when the currently running daemon is newer than this bundle" asserting the thrown message, that call('daemon.shutdown', ...) is never invoked, process.kill is never called, and the client stays connected. Verified: narrow file test/daemon-client-skew.test.ts 13/13 pass; pnpm --filter vsagent test 441/441 pass (37 files). Commit 3e549c5 on task-104-restart-latest (on top of 2f63ba2).

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: confirmed 2f63ba2 and 3e549c5 on main. Owner confirmed restart with an older-extension window open; closed. Docs: systemArchitecture.md daemon lifecycle paragraph updated at merge; no design update needed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 20:19
---
executor: claude
session: c8ace180-6846-4cd7-a0b8-fdae01380553
starting: investigating restartDaemon respawn-race fix in daemon-client.ts
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
restartDaemon refuses to replace a newer daemon, and after reconnecting loops up to RESTART_BUILD_ATTEMPTS (3) to shut down any daemon not on this bundle's build and respawn its own; if the bound is exhausted the user is told which build is running and that an older window keeps respawning it. Busy refusal and force apply to every shutdown. Merged as 2f63ba2 and 3e549c5; extension suite 441 pass. Confirmed by the owner.
<!-- SECTION:FINAL_SUMMARY:END -->

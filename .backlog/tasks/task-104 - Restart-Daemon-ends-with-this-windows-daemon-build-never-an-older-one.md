---
id: TASK-104
title: 'Restart Daemon ends with this window''s daemon build, never an older one'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 20:18'
updated_date: '2026-09-28 20:32'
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
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c8ace180-6846-4cd7-a0b8-fdae01380553] resuming: fresh agent picking up after prior session was cut off before code changes. Reading daemon-client.ts and tests next.

[c8ace180-6846-4cd7-a0b8-fdae01380553] Merged to main (2f63ba2, 3e549c5). Orchestrator review added the pre-shutdown newer-build refusal (3e549c5). Extension suite on main: 441 passed. systemArchitecture.md daemon lifecycle paragraph updated. Remaining: live check after installing the build (restart with an older window open).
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

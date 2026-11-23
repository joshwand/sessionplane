---
id: TASK-73
title: need to be more resilient to slow/failed daemon startup
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-14 06:15'
updated_date: '2026-11-21 09:38'
labels: []
dependencies: []
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
on fresh vscode launch i often have to restart exthost or reload window to get the daemon up and running and connected
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 When the first connect() fails (daemon slow to start, or spawn wait times out), the client keeps retrying with backoff instead of giving up; a window recovers without restarting the extension host
- [x] #2 Spawn wait accommodates a daemon that takes >4s to listen under load (observed ~7s with 7 extension hosts cold-starting)
- [x] #3 A window that loses the spawn race (another window holds daemon.lock) waits for and connects to that daemon rather than failing
- [x] #4 Regression tests cover slow-start and lost-race initial connect in daemon-client
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Route initial connect() failure into the existing backoff reconnect loop (extension.ts:1127 currently logs and stops)
2. Raise SPAWN_WAIT_MS and/or keep waiting while daemon.lock is held by a live owner
3. Sidebar shows connecting during retries; error message only after sustained failure
4. Tests in packages/extension for slow-start and lost-race
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[139af37b-5f05-4fd7-b8ca-18652070b89f] Branch worktree-agent-a804f305e6d641979 @fde0990: connectWithRetry backoff, spawn wait 15s extended to 60s while daemon.lock live, lost-race waits. Orchestrator verified: tsc clean, extension suite 39 files / 508 tests pass after pnpm -r build. Sonnet review found: stale lock + recycled pid prevents spawn forever (client checks pid only, not procStart); overlapping connect attempts (untracked retry timer, no in-flight guard); dispose mid-connect can still spawn/open. Sent back to implementer for fixes plus tests.

[139af37b-5f05-4fd7-b8ca-18652070b89f] Review fixes 5040f8c: lock stops suppressing spawn after one exhausted wait (stale lock/recycled pid); single in-flight connect + single tracked retry timer; dispose honored mid-connect; lastSpawnAt refreshed after a timed-out own-spawn wait. fd7fca9 comment placement. Merged to main a3c1819 (merge, not squash). Verified on merged main: pnpm -r build clean; pnpm -r test all pass (protocol 66, session-view 75, transcript 247, webview 1086, daemon 1293 + 5 skipped, extension 690); daemon-client-startup.test.ts 10 tests cover slow start under held lock, lost race, stale lock spawn, no respawn mid-startup, retry recovery, one stall report, dispose mid-connect, concurrent connect. Docs: daemon-lifecycle.md gains "Client connect and startup wait"; systemArchitecture.md daemon lifecycle sentence updated. Remaining: real multi-window cold start with the installed build not yet exercised; status left In Progress until it is.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: confirmed a3c1819 on main, all ACs ticked. Kept In Progress by owner decision until a multi-window cold start on the installed build is tried.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-18 05:35
---
executor: claude
session: 139af37b-5f05-4fd7-b8ca-18652070b89f
starting: delegating fix to Sonnet worktree agent. Evidence 2026-11-18: daemon pid 92415 spawned 05:17:37Z, listening 05:17:44Z (~7s) while 7 ext hosts cold-started; SPAWN_WAIT_MS=4000 elapsed, window logged "vsagent daemon did not start" and never retried.
---
<!-- COMMENTS:END -->

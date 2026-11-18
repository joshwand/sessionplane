---
id: TASK-73
title: need to be more resilient to slow/failed daemon startup
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-14 06:15'
updated_date: '2026-11-18 05:35'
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
- [ ] #1 When the first connect() fails (daemon slow to start, or spawn wait times out), the client keeps retrying with backoff instead of giving up; a window recovers without restarting the extension host
- [ ] #2 Spawn wait accommodates a daemon that takes >4s to listen under load (observed ~7s with 7 extension hosts cold-starting)
- [ ] #3 A window that loses the spawn race (another window holds daemon.lock) waits for and connects to that daemon rather than failing
- [ ] #4 Regression tests cover slow-start and lost-race initial connect in daemon-client
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Route initial connect() failure into the existing backoff reconnect loop (extension.ts:1127 currently logs and stops)
2. Raise SPAWN_WAIT_MS and/or keep waiting while daemon.lock is held by a live owner
3. Sidebar shows connecting during retries; error message only after sustained failure
4. Tests in packages/extension for slow-start and lost-race
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-18 05:35
---
executor: claude
session: 139af37b-5f05-4fd7-b8ca-18652070b89f
starting: delegating fix to Sonnet worktree agent. Evidence 2026-11-18: daemon pid 92415 spawned 05:17:37Z, listening 05:17:44Z (~7s) while 7 ext hosts cold-started; SPAWN_WAIT_MS=4000 elapsed, window logged "vsagent daemon did not start" and never retried.
---
<!-- COMMENTS:END -->

---
id: TASK-43
title: >-
  bug: daemon shutdown unlinks daemon.json it no longer owns, splitting clients
  across two daemons
status: Done
assignee:
  - '@josh'
created_date: '2026-08-28 22:14'
updated_date: '2026-08-28 22:35'
labels: []
dependencies: []
references:
  - packages/daemon/src/main.ts
  - packages/extension/src/daemon-client.ts
type: bug
ordinal: 61000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed 2026-08-28: two daemons alive at once (pids 50656 and 75991), two editor windows each attached to a different one, showing different Active session counts. Root cause: `shutdown()` in `packages/daemon/src/main.ts` unlinks `~/.vsagent/daemon.json` unconditionally on exit. When the exiting daemon is an orphan (another daemon has since registered), the unlink deletes the live daemon registration; the next client that reconnects finds no file, spawns a fresh daemon, and the split recurs. Startup already refuses to clobber a live registration (pid-alive check), so the shutdown path is what defeats it. A secondary gap: a daemon that has lost its registration never notices, so an orphan serves its attached clients indefinitely.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A daemon exiting while another daemon owns daemon.json leaves the file untouched (it only unlinks a registration recording its own pid)
- [x] #2 A daemon that discovers another live daemon owns daemon.json retires when idle rather than serving forever, so its clients migrate to the registered daemon
- [x] #3 Daemon tests cover both: shutdown with a foreign registration present, and orphan self-retirement
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. New module packages/daemon/src/registration.ts: removeRegistrationIfOwned(infoPath, pid) — read daemon.json, unlink only when it records our pid; RegistrationWatchdog — periodic tick that reads daemon.json and (a) does nothing when it names us, (b) rewrites our registration when the file is missing/unparseable/stale (dead pid or failing healthz), (c) when another live daemon owns it (pid alive and healthz answers), logs and calls onYield once no runner is mid-turn, so the daemon exits and its clients reconnect to the registered daemon via daemon.json. Deps (read/write/isAlive/probe/hasRunningWork/now) injected for tests.
2. Wire into main.ts: shutdown() uses removeRegistrationIfOwned; start watchdog after writing registration; onYield -> shutdown(reason).
3. Unit tests packages/daemon/test/registration.test.ts covering conditional unlink and all watchdog branches, including running-work deferral.
4. Full daemon suite, then workspace build.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Verification: packages/daemon/test/registration.test.ts (10 tests) covers conditional unlink (owned/foreign/corrupt/missing) and every watchdog branch (self-owned no-op, missing-file rewrite, dead-owner reclaim, live-foreign yield, running-work deferral with single-shot yield, recycled-pid reclaim). Full daemon suite 512 passed / 2 skipped; workspace build clean. Packaged as vsagent-0.1.12.vsix and installed; the three old-build daemons running at fix time still carry the blind unlink, so windows must be reloaded (or daemons stopped once) for the fixed build to take over — after that the watchdog self-heals any future split.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Root cause: daemon shutdown() unlinked ~/.vsagent/daemon.json unconditionally, so an exiting orphan deleted the live daemon registration and the next reconnecting client spawned yet another daemon, splitting windows across servers. Fix: new packages/daemon/src/registration.ts — removeRegistrationIfOwned (unlink only a registration recording our own pid, wired into main.ts shutdown) and RegistrationWatchdog (60s tick: rewrites a missing/stale registration; when another live daemon owns the file, logs and shuts down once no turn is running, so clients reconnect to the registered daemon). Verified by 10 new unit tests plus the full daemon suite (512 passed).
<!-- SECTION:FINAL_SUMMARY:END -->

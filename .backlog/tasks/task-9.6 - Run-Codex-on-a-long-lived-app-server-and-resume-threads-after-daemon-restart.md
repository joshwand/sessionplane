---
id: TASK-9.6
title: Run Codex on a long-lived app-server and resume threads after daemon restart
status: To Do
assignee: []
created_date: '2026-10-04 05:48'
updated_date: '2026-11-21 09:42'
labels:
  - lifecycle
  - daemon
  - codex
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 234152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent-lifecycle section 6.9: spike TASK-9.2 showed codex app-server 0.160.0 keeps turns running across client disconnects and replays pending approvals on thread/resume. Move the daemon's Codex connection pool from daemon-owned stdio children to app-server processes that outlive the daemon (owned via the generic supervisor or codex app-server daemon mode, to be chosen with evidence), connected over a socket transport.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Codex app-server processes survive a daemon restart, and the restarted daemon reconnects to them
- [ ] #2 After restart the daemon resumes each thread it owns; a turn in flight keeps streaming to the panel and its result is shown
- [ ] #3 An approval pending at restart is shown once and can be answered
- [ ] #4 Events emitted while disconnected are recovered from the thread/resume or thread/read turns, not lost
- [ ] #5 Provider credential overlays keep isolated app-servers, as today
- [ ] #6 A Codex version mismatch between the running app-server and the daemon's vendored bindings is detected and handled deliberately
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Hosting evidence (codex 0.160.0, temp CODEX_HOME copies). (1) --listen unix://PATH works: the socket speaks WebSocket (HTTP Upgrade, 101), NOT raw JSONL; node ws connects with ws+unix:///path and initialize round-trips. Codex creates the socket as a symlink to /tmp/codex-daemon-<uid>/<sha256> (0700 dir, 0600 socket, .lock file), so path length limits are handled. Auth is filesystem permissions; --ws-auth flags apply to TCP ws only. (2) A plain detached 'codex app-server --listen unix://..' started from a subshell survives its launcher exiting. (3) 'codex app-server daemon start' is per-CODEX_HOME: socket at CODEX_HOME/app-server-control/app-server-control.sock, state in CODEX_HOME/app-server-daemon, so isolated instances per CODEX_HOME work; survives the launcher (pid backend, returns JSON). Drawbacks: it installs a managed copy of the codex binary into CODEX_HOME/packages (and an updater loop process that 'daemon stop' leaves running; update may interrupt running work), ignores -c config overrides (verified: fresh start with -c shows no -c in the server argv; alreadyRunning start ignores them too), and one server per CODEX_HOME so overlays that differ only by -c cannot be isolated. Recommendation: detached app-server launched by vsagent (own --listen unix:// socket per pool key, vsagent controls args/env/-c), owned via the generic supervisor (TASK-9.4) once available; not daemon mode. Transport: unix socket via ws+unix, no token needed. Not tested: crash behaviour, version skew.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 committed on branch worktree-agent-adc32ce14c9c9148d (commit e099160, based on main 1b2ff48). New packages/daemon/src/runners/codex-socket.ts (launch child with --listen unix://PATH, connect via ws+unix with retry until socket exists or child exits). CodexAppServerTransport gains option socketPath: launches the server, connects WebSocket, one JSON-RPC message per text frame; stdio path unchanged for direct users (catalog, feed, model-list). CodexConnectionPool allocates a mkdtemp socket dir per launch (0700) unless spawnProcess/socketPath given, removes dirs on close; pool key/lease semantics unchanged. fake-codex-app-server.mjs fixture serves WebSocket on --listen unix://. Tests: test/codex-socket.test.ts (4). Passing: codex-socket, codex-pool, fake-codex-app-server, codex-rpc, codex-runner, interrupt-send-turn-active, session-removed, model-list-*, codex-live/feed/catalog, runner-profile-wiring, daemon-singleton and built-job-lifecycle (after pnpm build); tsc --noEmit clean. Full vitest run was not completed (stalled without dist before build). Notes for later increments: (a) server child is still owned by the transport; for outliving the daemon move launch out of transport into a supervisor and pass a discovered socketPath without spawn (launchCodexServer is already separate); (b) connection loss vs server exit are both reported via onExit today, rediscovery needs to distinguish them; (c) pool entries still go failed on exit and require explicit resume, thread/loaded/list + thread/resume belongs in the pool reconnect path; (d) approval replay arrives as server requests with original ids after thread/resume, owners map is cleared on exit so de-dup must key on request id; (e) version skew check lives in transport.initialize (versionWarning only). Memory: systemArchitecture.md Codex pool description needs update (socket transport, per-launch socket dir).

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Review fixes. Finding: real codex 0.160.0 launched with --listen unix:// and stdin pipe does NOT exit on stdin EOF (alive 4s after stdin.end(); exited only on SIGTERM), so a SIGKILLed daemon orphans its socket servers. Implemented pidfile (server.json: server and owner pid+ps lstart) in each vsagent-codex-* dir plus sweepOrphanedCodexServers() at server startup: kills only when owner gone, server pid+start time match and command line names that dir; removes dirs, skips pidfile-less dirs younger than 60s. Also: per-transport socket dir removed on failure/replace/close; ws handshakeTimeout and per-attempt deadline; stderr tail and --listen unix:// version hint on early exit; socket path length check (104 darwin/108 linux, ENAMETOOLONG not retried); write() throws when ws not OPEN. Not done: dedicated test for write() on a closed socket.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 (e099160, review fixes 5bbebf2) merged to main at 37b54dc. Verified: full daemon suite on merged branch passed (1160 passed, 5 skipped); live real codex 0.160.0 turn replied OK over the unix socket; after kill -9 of the daemon the orphaned app-server was killed and its socket dir removed by the next daemon within about 1s. Docs updated: systemArchitecture.md (Codex pool), repoStructure.md, agent-lifecycle.md 6.9 hosting decision. Untested: write() on a non-open socket; sweep with pid or command-line mismatch. Next: servers outliving the daemon (supervisor-owned), rediscovery, thread/resume, approval de-duplication.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: moved back to To Do; no work since 2026-10-04. Done: increment 1 (hosting over a unix socket, orphan sweep) merged as 37b54dc. Next: servers outliving the daemon, then reconnect and thread resume with a turn in flight, pending approvals, recovery of events missed while disconnected, credential-overlay isolation (AC5), and Codex version-mismatch handling. No ACs ticked yet.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 06:18
---
executor: claude; session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent); starting increment 1: hosting evidence and socket transport
---
<!-- COMMENTS:END -->

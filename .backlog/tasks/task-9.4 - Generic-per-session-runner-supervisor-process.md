---
id: TASK-9.4
title: Generic per-session runner supervisor process
status: Done
assignee:
  - '@claude'
created_date: '2026-10-04 05:48'
updated_date: '2026-10-04 09:54'
labels:
  - lifecycle
  - daemon
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
ordinal: 232152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agent-lifecycle section 6.9 decisions 1, 4 and 5: a supervisor process that owns one runner's stdio child so the runner outlives daemon restarts and crashes. It parses no provider protocol. It logs all child output to an append-only on-disk log, serves a local socket where the daemon attaches, acknowledges offsets, writes input and receives exit events, and replays from the last acknowledged offset on attach. The prototype in spikes/claude-reattach/supervisor.mjs is a reference only.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A supervisor started for a stdio command keeps the child running after the attaching client exits, and a new client can attach and exchange input and output with it
- [x] #2 On attach, output written since the client's last acknowledged offset is replayed in order, including output produced while no client was attached
- [x] #3 The output log is bounded on disk with a stated retention rule, and a client whose acknowledged offset predates retention is told so rather than silently given a partial replay
- [x] #4 The daemon can enumerate live supervisors after its own restart and verify each one's identity (pid plus process start time) before attaching
- [x] #5 The supervisor exits when its child exits, on an explicit stop, or after a configurable idle timeout with no attached client and no input; the child is terminated on stop and timeout
- [x] #6 Contains no provider-specific parsing, verified by tests driving it with a non-Claude stdio program
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 committed 2a8916f on branch worktree-agent-ae090d04baf09c4a3. Added packages/daemon/src/supervisor/{protocol,runner-supervisor,runner-supervisor-main,client}.ts, esbuild entry dist/runner-supervisor.js, test/supervisor/runner-supervisor.test.ts (4 pass; daemon build ok). Design: log records [u8 stream][u32 len][data], offset = record start byte position, acks are record boundaries; supervisor serves unix socket supervisor.sock in its directory, writes status.json (pids, socket) and exit.json; config delivered over IPC. Left for AC3-5: log retention (acks currently no-op, log unbounded, replay validates only offset <= size not boundary), discovery after daemon restart (status.json has pids but no identity proof or token; socket unauthenticated, relies on 0700 dir), idle timeout/stop (only exit linger of exitLingerMs, no stop frame, no kill of child on request), backpressure to slow clients (sync write, unbounded socket buffering).

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 on branch worktree-agent-ae090d04baf09c4a3 (2a8916f, unmerged): src/supervisor/ (protocol, supervisor, main, client), runner-supervisor esbuild bundle, 4 tests. Orchestrator ran the 4 tests, all passed, and tsc was clean. A Sonnet review found: orphaned child on listen failure; socket not 0600 and no exclusivity lock; mid-record offsets accepted; supervisor leaked on launch failure; multiple clients unenforced; robustness gaps; thin tests. Fix agent stopped by an unrelated restart; a replacement agent continues.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Review fixes 1-7 done in worktree commits 40da06a, b0cda4f: listen-before-spawn, pidfile lock, 0700/0600 modes, boundary validation and torn-tail truncation, single-client replace, launch hardening, 17 supervisor tests passing. Unmerged.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 plus review fixes (40da06a, b0cda4f) merged to main at 073a131. Orchestrator verified 17 supervisor tests and tsc on branch and main; full daemon suite passed after merge. Docs updated: systemArchitecture.md, repoStructure.md, agent-lifecycle.md 6.9. Remaining: AC3 retention, AC4 discovery with identity proof, AC5 stop and idle timeout. Untested: Electron launch path, stale-lock recovery.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC5 increment on branch worktree-agent-a73ba5d470d658257 (574d74f, unmerged): stop frame (type 4), killGraceMs SIGTERM-to-SIGKILL escalation, idleTimeoutMs (default 30 min, 0 disables), exit reasons child-exit/stop/idle-timeout in exit.json and exit frame; 6 new tests. Orchestrator ran test/supervisor/ 9 times: 8 passed 23/23, the first cold run failed 1 test (flake, unidentified); tsc -b clean. The subagent could not run backlog commands from its worktree (harness refusal), so this note is the orchestrator record. Under Sonnet review.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC5 merged to main at 6e2b7e3 (574d74f stop frame, idle timeout, exit reasons; f3b35de review fixes: child in its own process group with group SIGTERM/SIGKILL and a post-SIGKILL deadline, idempotent shutdown, timer bounds rejected, unknown exit reason is a protocol error, 8 more tests; orchestrator commit writing exit.json and status.json atomically). Orchestrator verified: supervisor tests 31/31 in 8 consecutive runs; on main daemon tsc clean and full daemon suite 1185 passed, 5 skipped. Flake: test/supervisor failed 1 test in 3 of about 12 early runs (twice in "records child-exit when the child exits by itself"); failure output was never captured. Suspected cause, a reader seeing exit.json between create and write, was not reproduced with the old write in 18 further runs, so it is unproven; the atomic write is kept on its merits. Untested: client attaching during the 250 ms drain, descendants that leave the process group, input resetting the idle clock. Docs: systemArchitecture.md runner supervisor paragraph and agent-lifecycle.md 6.9 supervisor-core notes updated. Remaining: AC3 retention, AC4 discovery with identity proof.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC4 on branch worktree-agent-a7a5ac9773a4c53af (f2a5b57, unmerged): process-identity.ts (ps lstart under TZ=UTC, LC_ALL=C), discovery.ts (live / exited / stale / mismatch / unverifiable / unreadable), status.json gains start times, a random attach token and an opaque label; attach requires the token. Orchestrator verified: supervisor tests 39/39 in 3 runs, tsc -b clean. Under Sonnet review. Subagent could not run backlog commands in its worktree; this note is the orchestrator record.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC4 merged to main at ff7f6ca (f2a5b57 identity, discovery, attach token; b95ab92 review fixes: directory reuse clears old records under the lock, stale cleanup deletes only the lock it still names plus the in-directory socket, per-entry error isolation, Linux start time from /proc/<pid>/stat field 22, unverifiable beats exited, token validation, 11 more tests). Orchestrator verified: supervisor tests 50/50 in 3 runs; on main daemon tsc clean and full daemon suite 1204 passed, 5 skipped. Untested: Linux /proc read path (parser only), daemon wiring of discovery (not built). Docs: systemArchitecture.md, repoStructure.md, agent-lifecycle.md 6.9 supervisor-core notes. Remaining: AC3 log retention.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC3 on branch worktree-agent-aaf088822e6e13ea3 (735d587, a108881, unmerged): segmented output log (output-<start offset>.seg), soft cap deletes only acknowledged segments, hard cap deletes regardless, typed retention-gap refusal (frame 20, SupervisorRetentionError), acks recorded and validated, legacy output.log migrated to segment 0. Orchestrator verified tsc -b clean; supervisor tests 58/58 in 15 of 16 runs, the first cold run failed the first retention test (output not captured, not reproduced under load). Sonnet review: no data-loss bug; findings on replay backpressure (256 MiB buffered synchronously), partial-write recovery, segmentBytes vs caps, legacy file left beside segments, test gaps. A fix agent is addressing these and the cold-start flake.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] AC3 merged to main at 261ba05 (735d587, a108881 retention; cc5bbd3 drain-aware replay with pins, partial-write truncation, config and legacy-file checks; 78c91a8, 36cdcf3 shutdown lets a replaying client finish and get the exit frame, open-time trim, pin removal callback, log-failure exit reason, deterministic retention tests). Flake root cause found and reproduced: retention tests depended on whether the child's startup output landed before attach (failed 2 of 3 after tsc -b); tests now trigger appends explicitly. Orchestrator verified: tsc-then-test 3/3 at 76/76 on the branch; on main daemon tsc clean and full daemon suite 1230 passed, 5 skipped. Remaining outside this task: live-client backpressure, daemon wiring of discovery (TASK-9.5). Untested: Linux /proc read, replay shutdown deadline, failed flag after replay error. One unexplained failure of the lifecycle idle-timeout attach test was seen once by the fix agent and not reproduced. Docs: systemArchitecture.md, repoStructure.md, agent-lifecycle.md 6.9.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 05:59
---
executor: claude / session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent) / starting: increment 1, supervisor core (AC 1, 2, 6)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Generic per-session runner supervisor (packages/daemon/src/supervisor/): owns one stdio child in its own process group, logs output to a segmented, capped on-disk log with acknowledged-offset replay and a typed retention-gap refusal, serves a token-authenticated 0600 Unix socket, records identity (pid plus start time) in status.json for discovery after a daemon restart, and exits on child exit, stop, idle timeout or log failure with the reason in exit.json. Parses no provider protocol; tests drive plain Node programs. Verified by 76 supervisor tests (repeated runs, including the sequence that exposed the flake) and the full daemon suite on main (1230 passed, 5 skipped). Session 925043ea-f30c-4ceb-90e8-3dc0cf1171c5.
<!-- SECTION:FINAL_SUMMARY:END -->

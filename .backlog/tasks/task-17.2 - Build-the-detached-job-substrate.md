---
id: TASK-17.2
title: Build the detached-job substrate
status: In Progress
assignee:
  - '@codex'
created_date: '2026-08-24 06:06'
updated_date: '2026-09-08 02:36'
labels:
  - m3
  - detached
  - daemon
dependencies: []
references:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17
type: feature
ordinal: 29000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Create daemon-owned shells and watchers that survive turns, with spawn/list/stop, buffered output and unread watermark, agent sampling, and user-process adoption. Requires an RPC design review with Alex.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Alex approves the RPC design before incompatible surface changes
- [ ] #2 Jobs can be spawned, listed, and stopped
- [ ] #3 Output is buffered with a durable unread watermark
- [ ] #4 Agent sampling and user-process adoption have explicit ownership and safety behavior
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Review and approve the additive RPC design with Alex.
2. Add detached-job protocol types, request methods, and notifications.
3. Implement durable job metadata/output, process lifecycle, adoption safety, and sampling/feed behavior in the daemon.
4. Add focused protocol and daemon tests, including initiating-turn completion and daemon restart recovery.
5. Verify and finalize TASK-17.2 before starting TASK-17.3.

Approved foundation sequence: TASK-17.2.1 protocol contract; TASK-17.2.2 durable identity/lineage registry; TASK-17.2.3 provider evidence; then daemon projection integration. Each merges after independent review and verification before dependent work starts.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex. Initial inspection: Claude SidecarRef exposes toolUseId/spawnDepth but no immediate parent identity; nested ancestry must be recovered from an actual spawning tool call, otherwise unresolved. Codex generated Thread includes parentThreadId and legacy source.subAgent.thread_spawn.parent_thread_id. Existing turn-end TaskTracker.settleRunning synthesizes stopped state; new projection must not inherit that guess as verified completion. These are integration constraints for provider discovery.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Protocol checkpoint TASK-17.2.1 merged (implementation 0a0a91e); root build and workspace suite passed with 2,118 tests and 4 skipped. TASK-17.2.2 registry initial checkpoint 3d9122e remains unmerged pending review fixes: load/write serialization, semantic schema validation, structural identity keys, commit-only visibility, parent tombstone handling and immutable revisioned snapshots. Provider and server integration have not started.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Completed and merged recursive task foundation checkpoints TASK-17.2.1 through TASK-17.2.4, including Claude/Codex nested discovery and flag-gated read-only tasks RPC. Final independent build/full suite: 2161 passed, 4 existing skips. Nested stop/permission controls and detached-job supervisor/spawn/stop are still future increments; parent substrate remains In Progress. No dock/eyebrow changes or running daemon restart.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] executor: codex; resumed handoff. Evidence review confirms neither provider can currently advertise nested stop scope: Claude SDK has no descendant-scope guarantee or durable task execution identity; Codex runner lacks stopTask. Bounded TASK-17.2.5 preserves Claude nested permission provenance and exact routing with safety regressions, retaining recursive Stop disabled. No job/UI/live-provider work.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] Completed bounded TASK-17.2.5; main integrates 4316377 and 136227c with ancestry preserved. Root build/full suite passed 2167 tests, 4 existing skips. Claude nested permission provenance and concurrent attention are preserved; recursive Stop stays read-only pending provider stop-scope and exact execution evidence. Canonical task/breadcrumb mapping and live acceptance remain owed. Parent substrate stays In Progress; no jobs/UI/deployment added.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-08-31 00:37
---
session: 5f0c0403-87b4-4294-82f2-a75901c026b3
Alex approved all ten decisions in doc-1 section 17 as proposed, on 2026-08-30, in this session. Explicitly confirmed after being offered alternatives: (2) the per-job supervisor, accepting the extra process class in exchange for output and control surviving a daemon restart; (4) the agent-only unread watermark, where UI reads do not acknowledge; (5) and (6) samples as visible user-originated transcript messages that never silently wake a turn, with periodic sampling shipping manual-only behind a 30s floor and 3m default. The remaining decisions - sequencing (1), observe-only adoption (3), the jobs.* RPC shape (7), the resource ceilings (8), per-job fan-out stop-all (9), and "Open job log in terminal" as the wording (10) - were approved as written without alternatives being raised. AC1 is met; doc-1 is now the approved design and implementation is unblocked.

Note: this comment was first recorded earlier in the same session and then destroyed by a git reset --hard while moving unpushed commits onto a branch; this is a verbatim re-record of it.
---

author: @codex
created: 2026-09-08 00:17
---
executor: codex
session: 01a078fb-e803-7760-88fb-34eaf37d5dce
cwd: /Users/dev/work/vsagent
Alex approved the revised doc-1 design, including nested subagent tasks, on 2026-09-07: "design is approved, whats next". Sequencing and RPC approval criterion is satisfied. Next implementation increment is the recursive task foundation; this turn records approval and explains next steps.
---
<!-- COMMENTS:END -->

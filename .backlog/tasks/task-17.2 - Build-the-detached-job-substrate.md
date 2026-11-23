---
id: TASK-17.2
title: Build the detached-job substrate
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:06'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
  - daemon
dependencies: []
references:
  - _memory/knowledgeBase/designs/m3-detached-work.md
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17
type: feature
ordinal: 17010
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the approved recursive-task and detached process-job substrate. TASK-17.2.1 through TASK-17.2.6 are completed foundations; remaining work is explicitly tracked in TASK-17.2.7 through TASK-17.2.16: capability-safe controls, job protocol/storage/output, supervised lifecycle and recovery, observe-only adoption, manual sampling/feed, and end-to-end acceptance. This is the manual-first backend milestone. Periodic sampling remains separately approval-gated in TASK-17.4; dock and composer presentation belong to TASK-17.3 and TASK-17.1.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Alex approves the RPC design before incompatible surface changes
- [x] #2 Jobs can be spawned, listed, and stopped
- [x] #3 Output is buffered with a durable unread watermark
- [x] #4 Agent sampling and user-process adoption have explicit ownership and safety behavior
- [x] #5 Canonical nested transcript and permission targets preserve exact ownership; stop is enabled only with verified execution identity and scope, otherwise explicitly unavailable.
- [x] #6 Isolated end-to-end acceptance verifies turn independence, daemon restart recovery, bounded output, stale PID safety, and manual delivery acknowledgement.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Completed foundation: TASK-17.2.1–17.2.5; retain their verified completion history.
2. Resolve nested targets and evidence-gated controls in TASK-17.2.6–17.2.7. Unsupported provider controls remain explicitly unavailable.
3. Define job protocol and durable metadata/output in TASK-17.2.8–17.2.10, then read-only RPC/events in TASK-17.2.11.
4. Implement independent supervision in TASK-17.2.12 and daemon lifecycle/recovery integration in TASK-17.2.13.
5. Add observe-only adoption (TASK-17.2.14) and visible manual sampling/feed with durable acknowledgement (TASK-17.2.15).
6. Complete isolated recovery and provider-safety acceptance (TASK-17.2.16), then finalize this substrate before the dock. Periodic enablement is TASK-17.4, not a prerequisite for this manual-first milestone.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Produced the design-only M3 detached-work specification in doc-1. It covers lane terminology, sequencing, durable job/output/watermark records, a per-job supervisor for restart survival, observe-only adoption and PID reuse safety, sampling/feed semantics, additive RPC and events/errors, stale/version-skew behavior, dock/composer UX, terminal handoff, security/limits, testing, rollout, and ten explicit Alex approval decisions. No product code was changed.

[01a078fb-e803-7760-88fb-34eaf37d5dce] executor: codex. Initial inspection: Claude SidecarRef exposes toolUseId/spawnDepth but no immediate parent identity; nested ancestry must be recovered from an actual spawning tool call, otherwise unresolved. Codex generated Thread includes parentThreadId and legacy source.subAgent.thread_spawn.parent_thread_id. Existing turn-end TaskTracker.settleRunning synthesizes stopped state; new projection must not inherit that guess as verified completion. These are integration constraints for provider discovery.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Protocol checkpoint TASK-17.2.1 merged (implementation 3d37098); root build and workspace suite passed with 2,118 tests and 4 skipped. TASK-17.2.2 registry initial checkpoint 0aa4bb7 remains unmerged pending review fixes: load/write serialization, semantic schema validation, structural identity keys, commit-only visibility, parent tombstone handling and immutable revisioned snapshots. Provider and server integration have not started.

[01a078fb-e803-7760-88fb-34eaf37d5dce] Completed and merged recursive task foundation checkpoints TASK-17.2.1 through TASK-17.2.4, including Claude/Codex nested discovery and flag-gated read-only tasks RPC. Final independent build/full suite: 2161 passed, 4 existing skips. Nested stop/permission controls and detached-job supervisor/spawn/stop are still future increments; parent substrate remains In Progress. No dock/eyebrow changes or running daemon restart.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] executor: codex; resumed handoff. Evidence review confirms neither provider can currently advertise nested stop scope: Claude SDK has no descendant-scope guarantee or durable task execution identity; Codex runner lacks stopTask. Bounded TASK-17.2.5 preserves Claude nested permission provenance and exact routing with safety regressions, retaining recursive Stop disabled. No job/UI/live-provider work.

[01a07ed3-7265-7fc3-9398-4faa06ccc339] Completed bounded TASK-17.2.5; main integrates c61d67f and 1044338 with ancestry preserved. Root build/full suite passed 2167 tests, 4 existing skips. Claude nested permission provenance and concurrent attention are preserved; recursive Stop stays read-only pending provider stop-scope and exact execution evidence. Canonical task/breadcrumb mapping and live acceptance remain owed. Parent substrate stays In Progress; no jobs/UI/deployment added.

[01a07812-63a6-7af0-9697-6335a841bf8c] Added eleven remaining-work children TASK-17.2.6–17.2.16. Completed foundation children stay Done; parent remains In Progress because jobs, canonical target integration and acceptance are not complete. Periodic sampling is tracked separately as TASK-17.4.

[01a07812-63a6-7af0-9697-6335a841bf8c] TASK-17.2.6 completed and integrated: canonical transcript/lineage routing and evidence-only permission mapping. Root build and full suite passed 2169 tests /4 existing skips; independent review found no blockers. Remaining children are TASK-17.2.7–17.2.16; parent remains In Progress. Next is evidence-gated nested Stop capability review, not enabled by this increment.

[01a0822b-d77e-7d80-9165-92e6293dc31c] TASK-17.2.7 completed in merge 72a1e09: both current providers explicitly unsupported for recursive Stop, safety regressions and independent review complete. Root build/full suite passed 2176 tests/4 skips. Remaining work TASK-17.2.8–17.2.16; parent stays In Progress. No deployment.

[01a0822b-d77e-7d80-9165-92e6293dc31c] TASK-17.2.8 protocol-only checkpoint completed in merge 62afa02 (196a3dc + 035c323). Root build/full suite passed 2178 tests/4 skips; independent review clean. No job handlers, persistence or periodic enablement. Remaining TASK-17.2.9–17.2.16; parent remains In Progress; no deployment.

[01a0822b-d77e-7d80-9165-92e6293dc31c] TASK-17.2.9 metadata registry/recovery completed in merge8eabffd. Independent review approved; root build and full suite2195 passed/4 skipped. Runtime integration/output/supervision remain separate; remaining children TASK-17.2.10–17.2.16. Parent stays In Progress; nothing deployed.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Resumed from current child state, not obsolete root handoff: .1–.13 are Done; .14 observe-only adoption is underway in isolated service/RPC worktrees. Remaining .15 manual delivery and .16 acceptance follow. Initial unrestricted full-suite baseline encountered timing/load failures; reduced-concurrency daemon rerun is underway before change verification.

[01a08db4-b63a-77c1-acfd-031a000dc684] Completed TASK-17.2.14 in merge 9770bb3: observe-only adoption and validated log tailing. Also repaired a verified supervisor status/final-output liveness defect uncovered by acceptance. Root build and all package suites2292 passed/4 skips; independent reviews approved. Remaining .15 manual delivery (split .15.1–.15.4) and .16 end-to-end acceptance. Parent remains In Progress; nothing deployed.

[01a08db4-b63a-77c1-acfd-031a000dc684] Integrated manual-delivery foundations .15.1 confirmation, .15.2 durable receipts, .15.3.1 bounded owner tail, .15.4.1 sampling registry, plus .16.1 executable fake provider and .16.4 durable capacity ledger. Latest root workspace build and full daemon842 tests/4 skips passed. Remaining formatter/RPC wiring, runtime aggregate grants, owner maintenance/terminal expiry and built-daemon end-to-end acceptance are actively tracked under .15/.16; task is not complete. Resource audit found original per-store128MiB and nonexpiring32record cap inadequate, so bounded approved-scope fixes were added. Nothing deployed.

[01a09e92-d696-7f43-ab3e-645f349289ed] executor: codex; /root completed .16.2/.16.6 and final acceptance .16, integrating 86b0e2f and766e433 with ancestry preserved. All substrate children now Done. Root independent build/full suite2434 passed/4 existing skips; daemon934 vs prior913 (+21), no reductions. Manual-first jobs support spawn/read/stop, bounded durable output and agent acknowledgement, observe-only adoption, restart recovery and seven-day terminal expiry. Recursive task control remains evidence-gated and unsupported for current providers. Dock/composer and periodic sampling remain separately scoped tasks; nothing deployed.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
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

created: 2026-09-08 03:24
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
Backlog decomposition and scope reconciliation only; no implementation or completion claimed.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-14 06:21
---
executor: codex
session: 01a09e92-d696-7f43-ab3e-645f349289ed
agent: /root
starting: Recover saved retirement and built acceptance branches, finish remaining .16 children, independently verify and integrate.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a09e92-d696-7f43-ab3e-645f349289ed] Completed the approved manual-first detached-job substrate and all children. Final merges 86b0e2f and 44512ef deliver built recovery acceptance and safe terminal expiry. Independent build and 2,434 tests pass, with four existing skips. Current provider recursive Stop remains explicitly unavailable. No deployment or periodic enablement.
<!-- SECTION:FINAL_SUMMARY:END -->

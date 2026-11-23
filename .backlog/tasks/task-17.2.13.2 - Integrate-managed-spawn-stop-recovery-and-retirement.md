---
id: TASK-17.2.13.2
title: Integrate managed spawn stop recovery and retirement
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 21:18'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13.1
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.13
type: feature
ordinal: 17182
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Complete the remaining TASK-17.2.13 orchestration after supervised output access is safe. Wire managed jobs.spawn/stop with limits, verified lifecycle reconciliation and daemon busy/retirement handling. Coordinate TASK-56 without broadening automatic-upgrade policy. No adoption or sampling scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Spawn and idempotent stop validate requests before side effects, enforce active/retained/concurrent limits and expose verified transitions with approved errors.
- [x] #2 Startup reconnects authenticated surviving supervisors; absent/mismatched identity is lost, unavailable verification is unknown, and replacement PIDs are never signalled.
- [x] #3 Live managed jobs prevent ordinary or when-idle retirement; forced daemon shutdown leaves output/control recoverable.
- [x] #4 Integration tests cover initiating-turn completion, failed launch, concurrent stop, restart with continuing output and retirement behavior.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Harden supervisor lifecycle evidence, distinguishing absent identity from unavailable verification and handling immediate exit truthfully.
2. Integrate managed spawn/stop, limits, startup reconciliation and both daemon busy predicates.
3. Review independently, run build and full suite, merge verified branches and finalize task.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] Root integration review notes: use hasLiveWork/IdleGovernor busy seam rather than broad client upgrade changes. Supervisor processIdentity currently conflates absent and temporarily unverifiable; .13.2 must distinguish for lost vs unknown without signalling. Exercise very short-lived successful executables as well as delayed Node children: a child exiting before ps identity lookup must expose truthful terminal outcome and never claim verified running. Derive controls only from authenticated current supervisor evidence; do not persist authority.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Root read-side integration audit: main.ts wires IdleGovernor and RegistrationWatchdog to hasRunningWork (not only hasLiveWork). Managed-job busy semantics must cover both predicates or automatic idle/yield can still retire the daemon. Existing extension restartDaemon already honors DaemonBusy; keep TASK-56 automatic-upgrade policy untouched.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Next verified integration checkpoint after .13.1 is now ready. Supervisor output API and durable owner marker are available. Validate status/stop supervisor response shape before deriving lifecycle or control authority (output responses already runtime-validated). Task remains To Do; implementation has not started.

[01a08308-3c5a-76b2-98b8-e9bd21015776] Started two file-partitioned isolated checkpoints: /root/supervisor_lifecycle hardens supervisor status/stop and process evidence; /root/managed_lifecycle adds managed-jobs orchestration component. Root audited server integration: both retirement predicates need managed busy state, output flush must continue using sole supervisor writer, unavailable output must not hide lost/unknown metadata, and current TASK-56 policy remains untouched.

[01a08308-3c5a-76b2-98b8-e9bd21015776] Supervisor checkpoint 4f98912: lifecycle status validation and process identity distinctions; terminal refresh races corrected. Agent build and 11 supervisor tests passed; root verification ongoing.

[01a08308-3c5a-76b2-98b8-e9bd21015776] Integrated as 62cefba with ancestry preserved. Implementation agents /root/supervisor_lifecycle (bcc48f1), /root/managed_lifecycle (96afaf4), /root/server_lifecycle (81976f8); independent adversarial review /root/lifecycle_review and root. Runtime controls derive only from current authenticated evidence; private per-job owner nonce rejects sibling descriptors; unavailable evidence remains unknown, positive process identity loss becomes lost. Both hasLiveWork and hasRunningWork now block retirement for managed jobs. TASK-56 automatic-upgrade policy remains untouched; flag remains required.

[01a08308-3c5a-76b2-98b8-e9bd21015776] Root independent workspace build passed and integrated package diff exactly matches tested branch. Full workspace validation passed 2276 tests with four existing skips (+16 versus prerequisite baseline), using pnpm -r --workspace-concurrency=1 exec vitest run --maxWorkers=2 --minWorkers=1. Initial fully parallel run had disk/load timeouts plus a stop-completion assertion that was corrected to await verified terminal state. Regression coverage: 11 manager tests, 12 supervisor tests, 3 new RPC acceptance tests including actual runner idle transition, invalid-shebang failed launch, concurrent stop, new output after forced shutdown/restart, output invalidation byte counts and retirement. Test subprocesses cleaned separately; no user daemon restart/deployment.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 21:18
---
executor: codex; session: 01a082ce-c3d2-7080-951a-3fb9ebd97286; agent: /root. Created as the remaining deliverable inside already-authorized TASK-17.2.13. Implementation not started.
---

created: 2026-09-08 21:59
---
executor: codex; session: 01a08308-3c5a-76b2-98b8-e9bd21015776; agent: /root; starting: integrate verified managed lifecycle and retirement in isolated checkpoints.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08308-3c5a-76b2-98b8-e9bd21015776] Completed managed spawn/stop with validation and limits, authenticated restart reconciliation, recoverable output/control, and daemon retirement protection. Merged 62cefba; independent build and all 2276 tests passed with four existing skips under bounded test concurrency.
<!-- SECTION:FINAL_SUMMARY:END -->

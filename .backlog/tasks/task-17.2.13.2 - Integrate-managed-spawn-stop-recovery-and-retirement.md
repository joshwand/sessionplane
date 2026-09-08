---
id: TASK-17.2.13.2
title: Integrate managed spawn stop recovery and retirement
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-08 21:18'
updated_date: '2026-09-08 22:10'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13.1
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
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
- [ ] #1 Spawn and idempotent stop validate requests before side effects, enforce active/retained/concurrent limits and expose verified transitions with approved errors.
- [ ] #2 Startup reconnects authenticated surviving supervisors; absent/mismatched identity is lost, unavailable verification is unknown, and replacement PIDs are never signalled.
- [ ] #3 Live managed jobs prevent ordinary or when-idle retirement; forced daemon shutdown leaves output/control recoverable.
- [ ] #4 Integration tests cover initiating-turn completion, failed launch, concurrent stop, restart with continuing output and retirement behavior.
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

[01a08308-3c5a-76b2-98b8-e9bd21015776] Supervisor checkpoint b98b9bc: lifecycle status validation and process identity distinctions; terminal refresh races corrected. Agent build and 11 supervisor tests passed; root verification ongoing.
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

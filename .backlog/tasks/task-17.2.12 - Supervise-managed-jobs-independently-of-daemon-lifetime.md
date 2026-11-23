---
id: TASK-17.2.12
title: Supervise managed jobs independently of daemon lifetime
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.9
  - TASK-17.2.10
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17170
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the approved per-job supervisor and verified managed-process lifecycle in doc-1 section 5. Own process/control/output plumbing only; daemon RPC integration and retirement handling follow separately. Use isolated fixtures, not user processes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A managed child has explicit argv/cwd/environment handling and verified process identity; stdout/stderr reach the durable writer while the initiating turn or daemon exits.
- [x] #2 The daemon can authenticate/reconnect to its own surviving supervisor and observe normal exit or failure; arbitrary processes cannot impersonate a supervisor.
- [x] #3 Graceful stop and escalation reverify identity, remain idempotent, and never signal a reused PID; focused real subprocess tests prove output and control survive loss of the daemon-side connection.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect existing job registry/output-store boundaries and packaging conventions without modifying concurrent RPC/lifecycle-owned files.
2. Implement an isolated per-job supervisor process with authenticated local control/status, durable stdout/stderr handoff, and verified PID/start identity.
3. Add focused real-subprocess tests for daemon-connection loss, reconnect, normal/failure exits, and idempotent graceful/escalating stop including PID reuse defenses.
4. Run focused tests and build, record verified progress, and commit task/code changes for parent review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] Implemented isolated managed-job supervisor and packaged job-supervisor artifact. Launch configuration, including environment, crosses private IPC only; the 0600 loopback descriptor carries a random auth token and verified supervisor PID/start identity. The supervisor exclusively owns its JobOutputDisk writer, rolls bounded retention, streams stdout/stderr after launcher exit, and exposes authenticated reconnect status/stop. Stop rechecks PID/start identity before graceful group signal and escalation; no PID fallback signal is used. Focused real-subprocess tests pass: surviving launcher exit/output, reconnect/auth rejection, terminal launch failure, mismatched/unverifiable identity with zero signal injection, graceful/escalating idempotent stop. Integration limit for TASK-17.2.13: daemon/JobOutputStore must not load, append, compact, or ack a supervised job output disk concurrently; add a supervisor output read/projection/ack proxy or an explicit exclusive terminal handoff before wiring jobs RPC.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Follow-up review fixes: terminal status now publishes only after child stdio close and its append queue drains; failed launch still publishes authenticated terminal failure; fixture teardown stops only its verified children before ending supervisors; extension packaging deletes stale supervisor output when daemon source is absent. macOS stock ps start evidence is second-granularity, so supervisor control additionally requires its still-live direct ChildProcess handle (exit/signal fields must remain null) before every signal; it never falls back to a PID-only signal. A true restart identity with subsecond Darwin evidence needs a future native/libproc implementation; this increment reconnects to the surviving supervisor and does not reparent/restart it.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Final supervisor output fix: output data now batches for 25ms before durable appends and pauses both streams above a 512 KiB pending-byte high water mark, resuming below 256 KiB. Before each append, retention compacts for either the byte ceiling or index-entry ceiling; the real-subprocess regression forces a four-entry index ceiling with separate tiny chunks and proves later tail output remains captured. Focused daemon build and six supervisor subprocess tests pass.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Final ordering correction: output batching now retains one arrival-ordered chunk list and merges only adjacent chunks from the same stream. It never groups all stdout before stderr. Added deterministic stream-order regression; focused daemon build and seven supervisor tests pass.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] executor codex; agent /root. Independent reviewer /root/rpc_review approved final fixes for terminal output drain, index rollover, queue backpressure and ordered stream batching. Root branch build/full suite passed 2247 tests; after ancestry-preserving integration with .11, main build/full suite passed 2255 tests with four existing skips (+15 baseline). Seven supervisor tests cover real launcher exit, reconnect/authentication, launch failure, safe stop/escalation and output limits/order. vsce ls --no-dependencies confirms dist/job-supervisor.mjs ships. No production daemon/process intervention.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:19
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: approved remaining M3 scope decomposed at user request. To Do; implementation not started. One deliverable per isolated worktree/brief, sized for roughly 40 calls; split further if research shows more is required.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---

created: 2026-09-08 20:58
---
executor: codex
session: 01a082ce-c3d2-7080-951a-3fb9ebd97286
agent: /root/supervisor
starting: Implement per-job supervisor spawn, authenticated reconnect/status, durable output handoff, and PID/start-identity checked graceful/escalating stop with isolated real subprocess tests.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] Completed independent per-job supervisors with private IPC launch environment, nonce-authenticated reconnect, identity-checked direct-child stop, bounded durable ordered output, and packaged runtime. Integrated 6428d1f/013fb52/b4b7645; main build and 2255 tests pass, four existing skips. Darwin identity uses ps start plus surviving direct-child handle; supervisor replacement recovery is not supported. Safe daemon output routing follows in TASK-17.2.13.1.
<!-- SECTION:FINAL_SUMMARY:END -->

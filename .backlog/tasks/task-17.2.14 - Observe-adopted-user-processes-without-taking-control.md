---
id: TASK-17.2.14
title: Observe adopted user processes without taking control
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2
type: feature
ordinal: 17190
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver jobs.adopt as observe-only under doc-1 section 5.3. Own adoption/observation validation and lifecycle projection. An adopted process is not a managed child; takeover and arbitrary PID killing are outside M3.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Adoption verifies same-user/process-start identity where supported and records ownership/provenance; canStop remains false and no stdin/debugger/control attachment occurs.
- [x] #2 Without an explicit log, only lifecycle/provenance is available. An optional log is tail-only, realpath/allowlist checked and rejects unsafe file types.
- [x] #3 Tests cover PID reuse, unavailable identity, process exit, unsafe/unreadable log paths and rejected stop attempts without affecting user processes.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement an isolated observe-only adoption service that validates same-user PID/start identity and persists only private optional-log source metadata.
2. Poll lifecycle and tail explicit allowlisted logs through the shared output store without signals, provider reads, or control attachment.
3. Add focused injected-fixture regressions, commit a verified checkpoint, and hand off server wiring.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; parent session: 01a08db4-b63a-77c1-acfd-031a000dc684; agent: /root/adopt_service; researched registry/supervisor/output contracts and doc-1 §5.3. Starting isolated service; server integration remains with /root.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; parent session: 01a08db4-b63a-77c1-acfd-031a000dc684; agent: /root/adopt_service. Checkpoint 3517345: added adopted-jobs service and injected-fixture safety tests. The isolated worktree has no node_modules, so tsc/Vitest are unavailable here; server integration worktree must run the focused test. Private source offsets resume tail capture at EOF; at-least-once replay remains possible across a crash between output append and source-offset persistence.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; parent session: 01a08db4-b63a-77c1-acfd-031a000dc684; agent: /root/adopt_service. Verified service hardening checkpoint ffab839 after 0fdaa41: `tsc -p packages/daemon/tsconfig.json --noEmit`; focused adopted-jobs + job-registry suites, 29 passed. Added serialized registry retained-32 fence, unavailable/lost lifecycle tests, tail-at-EOF restart regression, and safe log-file checks. Server/RPC integration remains in /root/adopt_rpc.

[01a08db4-b63a-77c1-acfd-031a000dc684] Root baseline preserved while reconciling the task-note merge:2276 passed/4 existing skips before adoption. Default concurrency had12 timing/load failures; unchanged baseline daemon rerun with4 workers passed778/4. Adoption branch root build passed; root verified actual same-user observation against its own fixture PID and rejected Stop/stale identity. Full changed daemon suite passed791/4 with one worker after two subprocess timing failures at4 workers. Independent service/RPC cross-reviews approved. Current main visual/release commits through e233450 were merged preserving ancestry; final combined verification follows.

[01a08db4-b63a-77c1-acfd-031a000dc684] Root independently verified build and all six package suites on current-main integration:2292 passed/4 existing skips (protocol49, session-view73, transcript213, daemon792, webview829, extension336), plus protocol compiler fixtures. Baseline2276 grew by14 task-related tests and2 concurrent visual tests; none removed. A repeated baseline supervisor timeout was traced to status awaiting final output persistence after child reaping, repaired with explicit unknown/pending status and a deterministic barrier regression, and independently reviewed. Final daemon suite passed with one worker. Actual default same-user inspector was verified on a test-owned PID; stale identity and Stop rejected. Merge: c121b82; implementation/review ancestry preserved. No deployment or production daemon restart.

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

created: 2026-09-10 23:44
---
executor: codex; session: 01a08db4-b63a-77c1-acfd-031a000dc684; agent: /root; starting: observe-only adoption, validated optional log tailing and safety regressions.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] Completed observe-only jobs.adopt with same-user/start validation, immutable no-Stop control, verified provenance, safe explicit-log tailing, restart offsets and terminal retention. Unsafe/unreadable sources fail closed; no-log adoption exposes lifecycle only. Root build and2292 tests passed/4 existing skips; service/RPC/supervisor reviews approved; merged c121b82. Known limit: a daemon crash after appending log bytes but before source-offset persistence can replay the last chunk; adopted-log capture is at-least-once. POSIX identity uses ps start evidence; unsupported observation remains unavailable. No deployment.
<!-- SECTION:FINAL_SUMMARY:END -->

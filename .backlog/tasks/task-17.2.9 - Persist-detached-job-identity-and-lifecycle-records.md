---
id: TASK-17.2.9
title: Persist detached-job identity and lifecycle records
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 03:19'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.8
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
modified_files:
  - packages/daemon/src/job-registry.ts
  - packages/daemon/test/job-registry.test.ts
parent_task_id: TASK-17.2
type: feature
ordinal: 17140
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the durable vsagent-owned job registry from doc-1 sections 4, 5.2 and 14. Own metadata/provenance/lifecycle storage and recovery only; output bytes and process supervision are separate child tasks. Never write into Claude-owned job storage.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Stable job identity, ownership, creation provenance and lifecycle revisions persist atomically across reloads; deletion of an originating session does not erase independent job provenance.
- [x] #2 Startup handles corrupt/partial records and unknown schema versions without destructive mutation or fabricated live state; revisions and validated task/root relationships remain consistent.
- [x] #3 Tests cover interrupted writes, schema recovery, immutable snapshots and retained provenance; environment secret values are not persisted or exposed.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add daemon-only job registry with canonical per-job schema-v1 job.json, immutable creation/provenance, validated task/root linkage, allowlisted projection and bounded filesystem reads.
2. Serialize mutations; reserve revisions in an atomic global revision fence, append prepare audit evidence, atomically commit job.json, then append commit audit evidence. Define recovery and read-only behavior for each interrupted boundary without reusing revisions.
3. Recover retained metadata safely: reject newer schemas, preserve corruption/partial records, reconcile audit evidence, and project loaded nonterminal jobs unknown/noncontrollable until later verification.
4. Test crash boundaries, concurrency, provenance retention, immutable snapshots, schema handling, secret-field exclusion and path safety. Independently review, root-build/full-suite verify, merge and finalize metadata-only increment.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0822b-d77e-7d80-9165-92e6293dc31c] executor: codex; agent /root/job_registry. Design review retained events.jsonl in metadata scope rather than deferring it. job.json is canonical lifecycle authority; revision.json reserves globally unique revisions; prepare/commit audit evidence is reconciled against canonical record hash and event identity. Failed reservations leave gaps. Persisted running/control claims are not current authority after reload. Runtime process verification, outputs, RPC handlers and supervision remain later tasks.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Implementation checkpoint 1eed4e6 from /root/job_registry compiles and passes six focused tests, but is NOT accepted for integration. Parent source review found truncated-base64 audit fingerprint does not bind full lifecycle record; post-rename audit failure permits further queued writes; root-symlink checks occur too late; future-schema detection occurs after v1 shape validation. Requested SHA-256 full-record binding, read-only queued-write fencing, pre-I/O path checks, version-first detection and targeted regressions. Independent review remains active.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Agent amended its checkpoint to ac0aeeb (supersedes 1eed4e6) with SHA-256 record binding, queued-write fence after audit failure, root symlink rejection and version-first parsing; focused suite now 9/9 and daemon typecheck passed. Continued source review is not yet complete; no merge/acceptance claimed. Parent requested future fix commits preserve checkpoint ancestry rather than amend.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Adversarial reviewer /root/review_job_registry confirmed recovery blockers in ac0aeeb: missing reservation fence permits reuse, leaf audit symlink follows target, same-ID create can overwrite skipped corrupt record, invalid revision is inserted before validation, and loaded provenance can contradict root/session identity. Parent added concurrent-load/control-authority checks and write-size ceilings so records cannot exceed their own read limits. Agent is adding failing-first regressions and a separate fix commit; no integration yet.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Followup commits 2263e77 and e40ca60 preserve ancestry and address recovery/path/audit findings; 12 focused tests/typecheck pass. Last audit-history/capacity/recovery-append fixes were committed without their specifically requested regressions, so acceptance remains pending. A separate isolated agent /root/registry_regressions now owns missing failing-first recovery tests and readable formatting, while /root/review_job_registry continues independent review. No merge or deployment.

[01a0822b-d77e-7d80-9165-92e6293dc31c] /root/registry_regressions verified failing-first in disposable worktree at 2263e77: 17 tests ran, exactly 3 failed (historical audit conflict, prepare-only audit capacity, failed recovery append), 14 passed. Current fixed source passes all17. New tests also cover actual orphan prepare with no job.json and concurrent load/read/write guards. Reviewer confirms test design is meaningful. Final formatting/commit and root integration build/full suite remain.

[01a0822b-d77e-7d80-9165-92e6293dc31c] Final verified checkpoint: independent reviewer /root/review_job_registry approved 2430de1; parent reran registry17/17, then integrated root build and full suite passed2195 tests/4 existing skips (baseline2178/4; +17, none removed). Merge8eabffd preserves ac0aeeb,2263e77,e40ca60,2430de1. Actual prior-version run at2263e77 failed exactly3 of17, proving audit-history/capacity/recovery-append fixes. Temporary worktree dependency gaps were resolved for parent focused test via existing zod link; integrated root build resolves typecheck completely. No RPC/server registration, process supervision, provider-store access or deployment.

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

created: 2026-09-08 18:30
---
executor: codex; session: 01a0822b-d77e-7d80-9165-92e6293dc31c; agent: /root; starting: durable job identity/lifecycle metadata and recovery, isolated registry increment only.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0822b-d77e-7d80-9165-92e6293dc31c] Implemented standalone vsagent-owned durable job metadata registry: atomic canonical records, immutable provenance with canonical task validation, durable revision reservations, SHA-256-bound prepare/commit audit, safe reload/read-only recovery and allowlisted immutable projections. Reviewed and merged as 8eabffd; root build passed; full suite 2195 passed/4 skipped (+17), with failing-first evidence for three crash/recovery bugs. Sole-writer metadata component only; no RPC/process/output integration or deployment. Next TASK-17.2.10 remains unstarted.
<!-- SECTION:FINAL_SUMMARY:END -->

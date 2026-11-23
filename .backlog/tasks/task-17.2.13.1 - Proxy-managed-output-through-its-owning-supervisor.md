---
id: TASK-17.2.13.1
title: Proxy managed output through its owning supervisor
status: Done
assignee:
  - '@codex'
created_date: '2026-09-08 21:17'
updated_date: '2026-09-16 17:33'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.11
  - TASK-17.2.12
documentation:
  - _memory/knowledgeBase/designs/m3-detached-work.md
parent_task_id: TASK-17.2.13
type: feature
ordinal: 17181
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
First integration checkpoint within TASK-17.2.13: expose bounded output reads, projections and durable agent acknowledgements through the authenticated surviving supervisor. The daemon must never load, compact or write a live supervisor-owned output store. Preserve the existing cursor, retention and reader semantics; no public spawn/stop RPC in this checkpoint.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Authenticated supervisor output access returns bounded cursor data and durable reader acknowledgements, with matching existing store error and retention semantics.
- [x] #2 Daemon read-side dispatch can use supervisor-owned output without concurrent writer/compactor access; surviving-supervisor reconnect preserves output and reader cursors.
- [x] #3 Focused real-process tests prove continuing output during reconnect, cursor conflict and unread isolation, retention/index rollover, and rejection of unauthenticated output access.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend the authenticated supervisor endpoint with bounded output read, projection, and reader-ack operations backed by its sole JobOutputStore instance.
2. Add daemon routing that detects a verified live supervisor before output-store load/access and fails closed when the supervisor cannot be reached.
3. Add focused real-process regression tests for output/reconnect, cursor conflicts, reader isolation, retention rollover, and authentication; build and test the daemon package.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] Checkpoint 35cb368: supervisor now owns a job-scoped JobOutputStore and authenticated read/projection/ack endpoint; daemon reserves descriptor-owned directories before store load and fails closed when the supervisor is unavailable. Daemon build and focused real-process supervisor/RPC tests passed (12). Remaining before final review: direct daemon-to-supervisor routing integration and restore a meaningful tiny-index rollover seam.

[] Follow-up checkpoint: added durable pre-launch supervisor ownership marker, UTF-8-safe one-request socket framing, scoped index retention seam, terminal output state, and a real daemon restart/RPC proxy test. Build plus 13 focused tests pass.

[01a082ce-c3d2-7080-951a-3fb9ebd97286] Root verified final checkpoint 5962952 with workspace build and full suite: 2260 passed, four existing skips (+5 vs .11/.12 integrated baseline; +20 session baseline). Prior notes with blank brackets belong to this same parent session. Review corrections include ownership reservation before launch, immutable scoped stores, UTF-8 and once-only framing, typed/stripped response validation, approved error mapping, index/terminal retention, full escaped read, RPC restart/CAS/isolation and live-supervisor missing-descriptor refusal. Integrated ancestry-preserving branch; git diff verified packages exactly match tested branch.

[01a0ab43-0921-7b53-b9b9-60fa26895e3c] executor: codex; agent: /root; documentation maintenance only (TASK-80): canonical detached-work design moved to _memory/knowledgeBase/designs/m3-detached-work.md; doc-1 retained as a redirect. Implementation status unchanged.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-08 21:18
---
executor: codex; session: 01a082ce-c3d2-7080-951a-3fb9ebd97286; agent: /root. Created as a bounded deliverable inside already-authorized TASK-17.2.13. Implementation not started.
---

created: 2026-09-08 21:21
---
executor: 
session: 
agent: /root/output_proxy
starting: route supervisor-owned output reads, projections and durable acknowledgements through its authenticated endpoint.
---

created: 2026-09-08 21:38
---
Provenance correction for earlier blank fields: executor codex; parent session 01a082ce-c3d2-7080-951a-3fb9ebd97286; implementation agent /root/output_proxy in /private/tmp/vsagent-task-17-2-13-1; child session unavailable in root context. Review by /root/proxy_review; independent verification/finalization by /root.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a082ce-c3d2-7080-951a-3fb9ebd97286] Completed authenticated supervisor-owned output reads/projections/durable acknowledgements and safe daemon routing. Durable ownership markers prevent daemon writes even after descriptor loss. Six commits 35cb368 through 5962952 integrated; independent build/full suite passed 2260 tests with four existing skips. Public lifecycle integration remains TASK-17.2.13.2.
<!-- SECTION:FINAL_SUMMARY:END -->

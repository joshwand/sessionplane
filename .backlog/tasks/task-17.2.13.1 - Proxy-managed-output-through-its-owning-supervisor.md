---
id: TASK-17.2.13.1
title: Proxy managed output through its owning supervisor
status: In Progress
assignee: []
created_date: '2026-09-08 21:17'
updated_date: '2026-09-08 21:30'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.11
  - TASK-17.2.12
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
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
- [ ] #1 Authenticated supervisor output access returns bounded cursor data and durable reader acknowledgements, with matching existing store error and retention semantics.
- [ ] #2 Daemon read-side dispatch can use supervisor-owned output without concurrent writer/compactor access; surviving-supervisor reconnect preserves output and reader cursors.
- [ ] #3 Focused real-process tests prove continuing output during reconnect, cursor conflict and unread isolation, retention/index rollover, and rejection of unauthenticated output access.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend the authenticated supervisor endpoint with bounded output read, projection, and reader-ack operations backed by its sole JobOutputStore instance.
2. Add daemon routing that detects a verified live supervisor before output-store load/access and fails closed when the supervisor cannot be reached.
3. Add focused real-process regression tests for output/reconnect, cursor conflicts, reader isolation, retention rollover, and authentication; build and test the daemon package.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[] Checkpoint 88e32c6: supervisor now owns a job-scoped JobOutputStore and authenticated read/projection/ack endpoint; daemon reserves descriptor-owned directories before store load and fails closed when the supervisor is unavailable. Daemon build and focused real-process supervisor/RPC tests passed (12). Remaining before final review: direct daemon-to-supervisor routing integration and restore a meaningful tiny-index rollover seam.

[] Follow-up checkpoint: added durable pre-launch supervisor ownership marker, UTF-8-safe one-request socket framing, scoped index retention seam, terminal output state, and a real daemon restart/RPC proxy test. Build plus 13 focused tests pass.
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
<!-- COMMENTS:END -->

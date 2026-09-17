---
id: TASK-17.5
title: Deliver detached-job results automatically on exit
status: In Progress
assignee:
  - '@codex'
created_date: '2026-09-17 06:22'
updated_date: '2026-09-17 06:54'
labels:
  - m3
  - detached
  - delivery
dependencies:
  - TASK-17.2
documentation:
  - _memory/knowledgeBase/designs/detached-job-completion-delivery.md
parent_task_id: TASK-17
type: feature
ordinal: 182152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add an opt-in at managed-job creation to deliver one visible completion result to the originating session. Reuse existing sample formatting, delivery receipts and output coordination; wait for an attached idle target. Independent of periodic sampling and terminal access. The linked canonical spec defines the deliberately narrow first version.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A job-creation opt-in, default off, targets the originating session and remains independent of output sampling; no target picker or runtime configuration workflow is required.
- [ ] #2 Verified exit, launch failure or stop delivers actual exit facts with an existing bounded output sample; empty or previously sampled output still permits completion notification, while unknown/lost states do not.
- [ ] #3 Busy or unattached targets remain pending until attached and idle without interruption or automatic resume; existing dock feedback explains pending or failed delivery.
- [ ] #4 Existing delivery coordination and receipts prevent duplicate confirmed completion across repeated events, recovery and manual sampling; status-only completion has durable identity and ambiguous sends are not blindly retried.
- [ ] #5 Focused tests cover outcomes, empty output, busy-to-idle delivery, restart and uncertain sends; one Extension Host/provider check verifies visible delivery and agent response.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Extend shared receipts with durable completion identity and focused recovery tests.
2. Persist the creation opt-in and integrate event-driven completion delivery through existing samples and receipts.
3. Show completion feedback in the dock and verify the Extension Host/provider path.
4. Review, run build and workspace tests, merge isolated branches, and reconcile canonical documentation.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] executor codex; agent /root; reviewed spec for overengineering at user request. Narrowed to creation-time opt-in and originating-session delivery. Removed target switching, runtime toggle/cancellation workflow, seven-state dashboard, retry scheduler, capture deadline and bespoke output/retention rules. Retained idle-target deferral, status-only completion identity and existing receipt safeguards. Canonical spec updated; no code or architecture behavior changed. Implementation remains To Do.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] executor codex; agents completion_receipts, completion_contract, completion_ui implement isolated increments. Baseline receipt, session delivery and sample-context tests: 35 passed. UI checkpoint d41f38b: dock feedback and 11 focused tests passed; integration and parent verification remain.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Integrated contract 5c29a5b, receipts 8e60a5b, UI d41f38b and runtime 4648bf9 using merges. Parent independently verified 60 registry/managed tests, 31 receipt tests, 22 coordinator/context tests, and full workspace build. Fixed exact-optional schema typing and a scan-cleanup event race. Canonical architecture, project scope, detached-work design and completion design reconciled; live/provider and built-daemon acceptance still pending.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-17 06:23
---
executor: codex; session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899; agent: /root; created requested separate task and canonical spec. Design-only work; implementation remains To Do. Proposed default off, separate per-job exit policy, durable pending/receipt handling, status-only completion and visible target feedback. Reviewed current manual delivery and idle-target contract. Architecture/basic truths need no behavioral update because no implementation changed; parent design links the proposed spec.
---

created: 2026-09-17 06:30
---
executor: codex
session: 01a0ae0d-0bdb-7943-b9ef-fd82c21e6676
starting: Implement creation-time completion delivery using existing receipts and idle-session delivery.
---
<!-- COMMENTS:END -->

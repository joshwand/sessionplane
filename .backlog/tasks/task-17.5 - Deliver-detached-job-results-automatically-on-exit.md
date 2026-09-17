---
id: TASK-17.5
title: Deliver detached-job results automatically on exit
status: To Do
assignee: []
created_date: '2026-09-17 06:22'
updated_date: '2026-09-17 06:26'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0a1a6-448e-77d3-ba37-70bd68eb0899] executor codex; agent /root; reviewed spec for overengineering at user request. Narrowed to creation-time opt-in and originating-session delivery. Removed target switching, runtime toggle/cancellation workflow, seven-state dashboard, retry scheduler, capture deadline and bespoke output/retention rules. Retained idle-target deferral, status-only completion identity and existing receipt safeguards. Canonical spec updated; no code or architecture behavior changed. Implementation remains To Do.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-17 06:23
---
executor: codex; session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899; agent: /root; created requested separate task and canonical spec. Design-only work; implementation remains To Do. Proposed default off, separate per-job exit policy, durable pending/receipt handling, status-only completion and visible target feedback. Reviewed current manual delivery and idle-target contract. Architecture/basic truths need no behavioral update because no implementation changed; parent design links the proposed spec.
---
<!-- COMMENTS:END -->

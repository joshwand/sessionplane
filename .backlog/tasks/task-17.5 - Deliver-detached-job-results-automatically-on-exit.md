---
id: TASK-17.5
title: Deliver detached-job results automatically on exit
status: To Do
assignee: []
created_date: '2026-09-17 06:22'
updated_date: '2026-09-17 06:23'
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
Add a separate per-job completion-delivery policy so an agent can receive a visible result when a managed detached job exits, fails to launch or is stopped. Independent of periodic sampling and terminal log access. Proposed behavior, defaults, receipt semantics, pending delivery and acceptance scenarios are canonical in the linked design; this task records future implementation, not approval or shipped behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Per-job completion delivery is explicitly configurable, defaults off for existing and new jobs, identifies its target and remains independent of off/manual/periodic output sampling.
- [ ] #2 Verified managed-job exit, failure or stop produces one attributed visible completion result with actual exit facts and bounded output or a truthful no-output/unavailable-output explanation; unknown/lost state is never reported as completion.
- [ ] #3 Busy or unattached targets retain durable pending delivery without interruption or automatic resume; disabling cancels unsent delivery and pending/confirmed/uncertain states are visible.
- [ ] #4 Completion receipts survive restart and distinguish lifecycle notification from output watermarks; retries and concurrent manual or periodic deliveries do not duplicate confirmed completion or already acknowledged output.
- [ ] #5 Tests cover final-output capture, empty and previously sampled output, launch failure, stop, restart, unavailable targets, ambiguous provider acceptance and retention; a recorded Extension Host/provider check verifies transcript and dock behavior.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-17 06:23
---
executor: codex; session: 01a0a1a6-448e-77d3-ba37-70bd68eb0899; agent: /root; created requested separate task and canonical spec. Design-only work; implementation remains To Do. Proposed default off, separate per-job exit policy, durable pending/receipt handling, status-only completion and visible target feedback. Reviewed current manual delivery and idle-target contract. Architecture/basic truths need no behavioral update because no implementation changed; parent design links the proposed spec.
---
<!-- COMMENTS:END -->

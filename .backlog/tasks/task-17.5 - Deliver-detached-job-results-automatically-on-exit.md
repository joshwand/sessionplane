---
id: TASK-17.5
title: Deliver detached-job results automatically on exit
status: Done
assignee:
  - '@codex'
created_date: '2026-09-17 06:22'
updated_date: '2026-09-17 07:29'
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
- [x] #1 A job-creation opt-in, default off, targets the originating session and remains independent of output sampling; no target picker or runtime configuration workflow is required.
- [x] #2 Verified exit, launch failure or stop delivers actual exit facts with an existing bounded output sample; empty or previously sampled output still permits completion notification, while unknown/lost states do not.
- [x] #3 Busy or unattached targets remain pending until attached and idle without interruption or automatic resume; existing dock feedback explains pending or failed delivery.
- [x] #4 Existing delivery coordination and receipts prevent duplicate confirmed completion across repeated events, recovery and manual sampling; status-only completion has durable identity and ambiguous sends are not blindly retried.
- [x] #5 Focused tests cover outcomes, empty output, busy-to-idle delivery, restart and uncertain sends; one Extension Host/provider check verifies visible delivery and agent response.
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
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

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Independent integrated verification: full pnpm build passed; 144 daemon tests across seven files passed with one worker, including built-daemon failure/restart/dedup, empty output, previously sampled output, forced stop, launch failure, and interrupt replacement rejection/send failure. Dock 11/11 passed. Review found interrupt-fence release could strand a pending result; fixed in 51ea899 and verified. Real Extension Host fake-provider rendering passed via agent; live Claude response check was rejected by automatic approval review as authenticated external API access. AC5 remains open pending explicit live-check approval. Broad suite runs exposed filesystem-contention timeouts and two unchanged sidebar-clock failures; affected integrated tests pass in isolation.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Additional parent checks: webview 869/869 passed serially (earlier clock failures disappeared after midnight; sidebar code/test unchanged), extension 369 passed in sandbox plus all 8 socket-dependent tests passed with local socket permission (377 total). Real Extension Host fake-provider DOM assertion passed independently; fixture cleanup hit a transient process-exit identity probe race, being fixed before final harness completion.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Acceptance harness integrated (3ed5dea, cleanup fixes 2b6876e/e34ab01). Parent fake-provider Extension Host check passed including DOM assertion and verified fixture cleanup, exit 0. Final live check is explicitly awaiting user approval after auto-review rejected authenticated provider use. Worktree-local agent logs are consolidated here; completed contract/receipt/UI/runtime/interrupt branches are integrated and eligible for cleanup.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Repeated full-daemon recovery testing exposed an intermittent pending-delivery stall; 10-second waits still fail, so this is not accepted as timing noise. Investigation found CodexRunner.start unconditionally publishes idle after thread/resume even when authoritative thread status is active. An automatic completion can race the still-active resumed turn. Recovery fix and deterministic regression are in isolated worktrees; AC3 reopened until verified. Other final serial daemon tests passed (979 passed, 5 skipped; one new recovery test failed).

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Recovery root cause fixed in 1650781: resumed Codex runners retain authoritative active/waiting state; newer status notifications win over resume snapshots. Deterministic held-active regression 90f49a0 fails before the fix and passes after it. Final serial daemon suite: 984 passed, 5 opt-in skipped. Other package verification: protocol 49, session-view 73, transcript 213, webview 869, extension 377 passed (2565 passing tests total across package runs). Full build passed. Architecture, completion design, and Codex parity design reconciled. AC1–4 and both DoD items verified; only live provider-response portion of AC5 remains pending user approval after auto-review rejection.

[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] User explicitly approved live provider verification. VSAGENT_LIVE=1 Extension Host harness passed using normal permissions and two short Haiku turns: completion user message and subsequent assistant response both verified in the authoritative feed and rendered DOM. Provider session fbfb9362-c595-4edd-87c8-5d4e96b8a2dd; job 873118b0-f939-44ee-a62b-de75756d178a. Harness exit 0, owned daemon/supervisor cleanup verified. Log: /private/tmp/task-17-5-live-acceptance.log. AC5 now satisfied; all acceptance criteria and DoD items complete. Completion design, detached-work design and project scope now describe accepted behavior; architecture/Codex parity already reflect final implementation.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0ae0d-0bdb-7943-b9ef-fd82c21e6676] Implemented and merged default-off managed-job deliverOnExit, attached-idle originating-session delivery, bounded exit facts/output, durable confirmed/uncertain deduplication, dock feedback, and recovery/interrupt availability fixes. Build and 2565 package tests passed; 5 opt-in daemon tests skipped. Explicitly approved real Extension Host/Haiku acceptance passed: completion and provider response were visible in both feed and DOM, with verified fixture cleanup. Canonical architecture, project scope, detached-work/completion designs and Codex parity reconciled. All acceptance criteria complete.
<!-- SECTION:FINAL_SUMMARY:END -->

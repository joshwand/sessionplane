---
id: TASK-17.2.15.4
title: Integrate manual sampling and feed RPC delivery
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 07:32'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.15.1
  - TASK-17.2.15.2
  - TASK-17.2.15.3
parent_task_id: TASK-17.2.15
type: feature
ordinal: 17204
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Complete TASK-17.2.15 by wiring manual/off sampling state, jobs.sample and jobs.feedToSession through observable delivery and durable reader coordination. Periodic sampling remains disabled.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 RPC tests prove visible accepted sends, cursor advancement only after success, concurrent-request safety and restart reconciliation.
- [x] #2 Missing/unattached/busy targets are never silently resumed or queued; periodic mode is rejected and failures preserve unread output.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root starting isolated manual RPC integration from verified formatter, message bridge, receipts and registry sampling in /private/tmp/vsagent-job-manual-rpc.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; acceptance_provider unmerged manual RPC checkpoints77aff7b/61f714e compile with focused tests. Root review requires exact recovery filename identity, bounded receipt creation, conditional canonical metadata updates and honest truncation; active fixes underway. Full visible bridge/RPC scenarios remain.

[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root resumed on user instruction after prior workers disappeared. Relaunched /root/manual_finish in saved manual-RPC worktree at0acd5a2 for cap races/restart and durable truncation; remaining visible RPC acceptance follows.

[01a08db4-b63a-77c1-acfd-031a000dc684] Manual checkpoint022aa0d adds durable truncation and cap race/restart coverage; worker56focusedtests/buildpass. Independent retirement_finish review found tempfilename regex too broad, fix queued with final visibleRPC scenarios/error mappings.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:21
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Integrates the three verified manual-delivery components; periodic sampling remains outside this approved manual-first milestone.
---

created: 2026-09-11 01:05
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting independent registry-only sampling mutation .15.4.1; server integration still waits for approved formatter/tail.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; root integrated 62004e1 preserving ancestry after independent resource_runtime approval. Root daemon build and75focused RPC/receipt/registry tests pass. Visible no-UI accepted messages, refusal/noauto-resume, defaultack/ackfalse, canonicaltarget guard, durable truncation and receipt recovery, bounded rate/pair admission and post-intent authority revalidation verified. Intentional historical replay and lost-response retries lack public idempotency keys; no exactly-once claim for those.
<!-- SECTION:FINAL_SUMMARY:END -->

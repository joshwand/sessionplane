---
id: TASK-17.2.15.1
title: Confirm observable acceptance of manual job messages
status: Done
assignee:
  - '@codex'
created_date: '2026-09-11 00:20'
updated_date: '2026-09-11 00:43'
labels:
  - m3
  - detached
dependencies:
  - TASK-17.2.13
parent_task_id: TASK-17.2.15
type: feature
ordinal: 17201
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deliver the session-send confirmation boundary required by TASK-17.2.15. Explicit job messages are accepted only when the exact attributed user message is observable in the authoritative target feed, including without a UI subscriber. No silent resume or volatile busy queue acceptance.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Confirmation matches the intended session and exact user payload, ignoring assistant echoes and unrelated messages.
- [x] #2 Tests prove observation-before-send registration, idle-target validation, unavailable targets and no UI subscription.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Introduce a prepare/dispatch observation boundary that acquires an internal authoritative feed lease and matches exact user text. 2. Revalidate the same attached idle runner immediately before dispatch; distinguish pre-dispatch refusal from ambiguous post-dispatch failure. 3. Add no-UI, wrong-session/echo, synchronous observation and unavailable-target regressions. 4. Independently review/build/test and merge.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; implementation /root/adopt_rpc; independent review /root/adopt_service; root verification and integration /root. Implemented exact authoritative user-item confirmation, private feed leases, unique delivery marker, stale snapshot rejection and bounded cancellation/cleanup. Reviewed checkpoint bfb659d5319c4018989c97a791b80de299497e39 merged preserving ancestry. Root workspace build passed; full daemon suite 804 passed/4 skipped (12 added); unchanged packages previously verified. No deployment.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-11 00:21
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Split existing manual-delivery scope into bounded reviewed checkpoints; implementation not started.
---

created: 2026-09-11 00:24
---
[01a08db4-b63a-77c1-acfd-031a000dc684] executor: codex; agent: /root. Starting authoritative feed observation and idle-target validation in an isolated worktree.
---
<!-- COMMENTS:END -->

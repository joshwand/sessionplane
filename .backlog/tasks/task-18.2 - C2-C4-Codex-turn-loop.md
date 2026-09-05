---
id: TASK-18.2
title: C2-C4 Codex turn loop
status: Done
assignee:
  - '@codex'
created_date: '2026-08-24 06:07'
updated_date: '2026-09-05 01:05'
labels:
  - codex
  - parity
  - turn-loop
dependencies:
  - TASK-18.1
parent_task_id: TASK-18
type: feature
ordinal: 32000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Implement incremental feed handling, all 18 ThreadItem types, and every server-request kind after the Codex foundations land.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Incremental feed updates render without waiting for turn completion
- [x] #2 All 18 ThreadItem types degrade into supported UI or tolerant raw rendering
- [x] #3 Every server-request kind has an explicit handling path
- [x] #4 Unknown future input cannot crash transcript rendering
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Inspect current protocol and feed/runner seams. 2. Implement incremental items and tolerant complete item conversion. 3. Implement protocol-specific request responses and notification scoping. 4. Verify focused tests, commit source, and record integration evidence.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] turn_loop verified increment: incremental started/completed and text/reasoning/plan/tool-output updates publish immediately without reads; all 19 variants in current generated ThreadItem union explicitly render, malformed/future payloads tolerate fallback. All 11 generated server requests have explicit prompt, protocol response, or safe failure paths; question UI answers remap question text to Codex IDs. Scoped notifications before startup and by active turn, preserved warnings, added pagination/helper wiring. Focused suites: 51 passed; daemon tsc passes; full daemon suite with required socket/process privileges: 553 passed, 2 skipped before final startup regression added. -32600 lacks detailed data in real CLI, so empty handling gated by allowUnpersistedThread option. Root integration and final acceptance checks remain.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Integration review found duplicate UI text risk: Codex feed item replacements and runner deltas both reached client. Server now suppresses Codex ephemeral chat.delta; feed remains authoritative. RPC regression exercises append, replace and runner deltas together and observes exactly chat.append/chat.replace; Codex and existing runner RPC suites 21 passed. Hardened malformed attachment-type and cyclic raw fallback conversion; 51 focused tests and daemon tsc pass. Follow-up commit pending integration.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Integrated bf3074a and b8f07b6 as 65a5a3f and bb9b5d1. Full integrated build/regression suite passed before duplicate-stream followup; followup has RPC evidence. Real production C13 exposed fresh-thread history error -32601 list_turns unsupported; investigating explicit fresh-state handling before finalization.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Production acceptance found fresh backend history returns -32601 list_turns unavailable. New fallback only for explicitly fresh empty feed verifies matching metadata-only thread/read before accepting empty. No-model ephemeral CLI probe confirmed unavailable item history while metadata read succeeds. Shared startPromise fixes concurrent cold subscriptions; hydration race test preserves historical-before-live ordering. Subscription tail plumbing exposes real short-thread backward cursors and validates limits. Feed suite 12 passed; Codex/paging RPC suites 14 passed; daemon tsc passes. Integration remains with root.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Second live fresh-subscribe failure traced to catalog metadata deleting created placeholder before subscription. Added dedicated freshCodexThreads identity set independent of metadata cache, cleared on first turn completion/removal; feed revokes fallback upon user item or completed turn. Actual RPC regression uses catalog metadata plus real feed with transport responses, proving first subscribe succeeds and post-turn unavailable history rejects. RPC test and 12 feed tests pass; daemon tsc passes.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] C4 honesty review: generic permission UI sends no elicitation form content, so previous Allow silently declined. MCP elicitation now immediately returns explicit decline, emits explanatory provider notice, and presents no misleading approval. Server retains latest 50 notices with stable IDs for later/repeated snapshots and clears on removal/close. Runner test verifies response/no prompt/notice; RPC verifies later subscription, stable IDs and bounded retention. 23 runner tests, 21 Codex/runner RPC tests, final bounded RPC regression, daemon tsc pass. Root reports full real Codex acceptance and full suite pass before this focused fix.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 00:38
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; subagent turn_loop starting incremental feed, item coverage and explicit server-request handling in isolated worktree.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Implemented incremental authoritative Codex feed, all 19 current item variants, explicit paths for all 11 server requests, visible safe declines for unsupported MCP forms, structured errors, and robust startup/hydration/reconnect behavior. Verified with runner/feed/item/RPC tests, full monorepo regression suite, TypeScript/production build, and actual Codex0.153.3 streaming/approval/interrupt/cold-resume acceptance. All code integrated on main through 89e0512.
<!-- SECTION:FINAL_SUMMARY:END -->

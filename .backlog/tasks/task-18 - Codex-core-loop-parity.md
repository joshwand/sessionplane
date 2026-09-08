---
id: TASK-18
title: Codex core-loop parity
status: Pending Review
assignee:
  - '@codex'
created_date: '2026-08-24 06:05'
updated_date: '2026-09-05 02:46'
labels:
  - codex
  - parity
dependencies: []
type: feature
ordinal: 18000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Reach core-loop parity for Codex with graceful absence rather than feature-for-feature equivalence. Follow C0-C13 in ../knowledgeBase/designs/codex-parity.md, merging each increment before the next. Decisions still needed: cost readout, fork, skew policy, search merge, and not-installed presentation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 C0-C13 are delivered in the design's sequence
- [x] #2 Codex absence and signed-out states degrade gracefully
- [x] #3 Claude-only affordances are hidden for Codex sessions
- [ ] #4 A real Codex binary and Alex's Extension Host acceptance validate the completed loop
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Implement and verify foundations, turn loop, session features, then UI honesty and live acceptance. 2. Record evidence on each subtask. 3. Request the required human Extension Host acceptance after the implementation is reviewable.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] User explicitly requested subagents/worktrees. Four isolated worktrees active: foundations, turn-loop, session-features, UI/acceptance. Integrating in dependency order. Foundation landed and full build/regression tests passed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final verification complete: pnpm -r build && pnpm test passed all 2,014 tests; VSAGENT_CODEX_LIVE=1 pnpm --filter @vsagent/daemon exec vitest run test/codex-live.test.ts passed against final production build in 52.0s. No implementation or automated verification work remains. Parent and human-gated subtasks stay Pending Review awaiting requested explicit presentation and Extension Host acceptance.

session: Codex acceptance-checklist conversation, 2026-09-04 (session ID variables unavailable). Alex completed his chosen manual review in docs/codex-acceptance.md and explicitly made all unannotated checks deferred/non-gating. TASK-18.4 records verified outcomes and exceptions. Prior statements that human checklist coverage alone blocks completion are superseded. Raw fileChange rendering, raw subAgentActivity rendering, and search availability are still open reports; no overall completion asserted.

session: Codex acceptance bug-fix conversation 2026-09-04 (session ID environment variables unavailable). TASK-18.4 is Done: all three inline acceptance bugs fixed and verified by full production build and 2054 standard tests. New session-scoped Codex search returns message IDs through paged history; UI navigation tested for both providers. Alex manual deferrals remain non-gating. No new manual recheck claimed; acceptance doc records fixes separately from original reports.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-08-27 20:08
---
Parity observation (Alex, 2026-08-27): Codex CLI exposes `/rename [name]`, but entering `/rename` in the vsagent composer is sent as ordinary chat text. Track the native rename surface in TASK-19.3; when evaluating parity, ensure vsagent does not misleadingly present unsupported Codex slash commands as model prompts.
---

author: @codex
created: 2026-09-05 00:35
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; starting: implement and verify C0-C13 sequentially. CLAUDE_CODE_SESSION_ID is absent in this Codex environment; using CODEX_THREAD_ID.
---

author: @codex
created: 2026-09-05 01:06
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; all C0-C13 implementation integrated from requested subagents/worktrees. TASK18.2 and18.3 Done. TASK18.1 and18.4 await explicit Alex presentation/Extension Host sign-off; parent cannot be marked Done before those human criteria are satisfied.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Implemented Codex core-loop parity: generated bindings, shared connections, streaming, server requests, attachments, permissions, token usage, paging, search, subagent/lifecycle updates and honest UI controls. Integrated isolated subagent worktrees on main. Production build, 2,014 regression tests and real Codex 0.153.3 production acceptance passed. Human presentation/Extension Host approval remains the completion gate.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-18.4
title: C12-C13 Codex polish and live acceptance
status: Pending Review
assignee:
  - '@codex'
created_date: '2026-08-24 06:07'
updated_date: '2026-09-05 01:08'
labels:
  - codex
  - parity
  - acceptance
dependencies:
  - TASK-18.3
parent_task_id: TASK-18
type: task
ordinal: 34000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Hide every Claude-only affordance for Codex sessions and validate the full loop against a real codex binary plus Alex's Extension Host acceptance.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Claude-only affordances are absent from Codex sessions
- [x] #2 The integration is exercised against a real Codex binary
- [ ] #3 Alex completes the Extension Host acceptance check
- [ ] #4 Version skew follows the approved policy
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Audit provider-specific controls and gate unsupported Codex surfaces with objective UI tests.
2. Surface catalog absence/version warning and settings inapplicability.
3. Add production-daemon real Codex opt-in test and Extension Host checklist; run available automated verification.
4. Leave Alex manual acceptance unchecked until performed.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0 ui_acceptance] Implemented provider-aware fork/diff/command/selection/image-only attachment controls, slash-command draft refusal, tokens-only dollar suppression, settings applicability, availability/version transition notices, preservation of pins during unavailable catalogs, search provider groups/warnings. Webview full suite 795 passed; added search/host capability checks pass; TS checks pass. Extension full suite needs built dist for packaging tests; targeted 20 tests pass. Added opt-in production daemon real CLI smoke test and Alex EDH checklist; real run pending integration; manual acceptance not performed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] UI and harness integrated 474dc41/c5f310d; production build passed. First actual live harness failed on fresh-thread subscribe: -32601 list_turns unsupported. Fix under way, no live criterion checked. Automated human checklist documented docs/codex-acceptance.md; Alex acceptance remains unperformed.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0 ui_acceptance] Added production-daemon restart/cold resume with tail=2 real backward cursor traversal, image semantics, interrupt and recovery, provider-scoped search, and deterministic approval deny/allow via files wholly inside temporary Git cwd. Live test now fails early on target-session errors, labels RPC errors with method. Root is executing against integrated production bundle; initial real run exposed CLI history compatibility and agents are fixing it. Corrected duplicate commandPalette key and added parsed-manifest regression (3 tests pass). Commit series through 2004524; human EDH acceptance still pending.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] C13 real production bundle PASSED: VSAGENT_CODEX_LIVE=1 pnpm --filter @vsagent/daemon exec vitest run test/codex-live.test.ts, codex-cli0.153.3, build92626f9-dirty.1788570006102, 54.9s. Covers streaming, images, interrupt/recovery, deny/allow with filesystem proof, search, restart, paging, cold resume, token accounting. Full regression suite and production build passed. Human Extension Host acceptance remains pending; final elicitation notice fix under review.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final UI DOM/extension boundary tests passed; real C13 live acceptance passed. 2026-09-04 requested Alex sign-off via asynchronous question for defaults and docs/codex-acceptance.md checklist; no human completion asserted.

[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Final-build live recheck PASSED in 52.0s on 7a557c8-dirty.1788570353741, Codex 0.153.3, after the shutdown-write fix. Both production daemon launches and all streaming/image/interrupt/approval/search/paging/cold-resume/token checks passed. Human sign-off question remains unanswered; AC3 and AC4 intentionally stay open.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 00:38
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0 (CODEX_THREAD_ID; CLAUDE_CODE_SESSION_ID unavailable)
starting: ui_acceptance subagent implementing C12 UI capability gating and C13 real CLI acceptance harness in isolated worktree
---

author: @codex
created: 2026-09-05 01:06
---
session: 01a06efc-c24a-7091-ad1f-6dbda33c35c0; implementation and automated checks complete. Awaiting Alex Extension Host checklist and presentation/skew sign-off explicitly required by AC3/AC4; no manual acceptance fabricated.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a06efc-c24a-7091-ad1f-6dbda33c35c0] Gated Claude-only UI and host actions; added image-only attachment controls, settings explanation, token-only accounting, provider-grouped search, and availability/version notices. Production-daemon live acceptance passed with Codex 0.153.3 for streaming, images, interrupt, allow/deny filesystem proof, search, paging, restart/cold resume and tokens. Final build and 2,014 default-suite tests passed. Alex Extension Host acceptance and skew-policy approval remain pending.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-90.1
title: OpenRouter live model-catalog discovery adapter
status: Done
assignee:
  - '@codex'
created_date: '2026-09-27 02:56'
updated_date: '2026-10-19 18:13'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 189152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add the OpenRouter provider adapter on top of TASK-90's discovery core. OpenRouter's GET https://openrouter.ai/api/v1/models is the only endpoint in this initiative confirmed live and working today (unauthenticated, returns provider-specific ids including anthropic/claude-opus-5.5), so this adapter ships first after the core lands and exercises the core's fetch abstraction, TTL cache, and fallback/merge behavior end to end.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The OpenRouter profile fetches its current model catalog from GET https://openrouter.ai/api/v1/models without requiring a credential, using the discovery core's fetch abstraction
- [x] #2 :batch-suffixed and ~-prefixed alias entries returned by OpenRouter are excluded from the discovered catalog
- [x] #3 Unit tests cover a successful OpenRouter fetch merging over the shipped catalog and cover alias/:batch filtering
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [x] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #4 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Verify public response and endpoint rules; implement/register adapter; test merge/filtering/opt-outs/fallback; typecheck and commit. Parent reconciles main memory.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063; codex openrouter_resume] Implemented unauthenticated canonical-effective-endpoint OpenRouter adapter; explicit OpenAI-compatible configuration opts out. Rejects redirects; filters batch/alias/nontext/duplicate entries; canonical_slug and name metadata preserved; safe errors preserve fallback. Verified tsc -b packages/daemon and 75 tests across three discovery suites (26 new). Public GET verified 470 records, 78 batch and 19 aliases with documented metadata. Reviewed architecture and affected designs: parent must reconcile model-catalog-discovery.md, custom-settings-window.md and systemArchitecture.md on main after integration; no memory edits in worktree. Worktree dependencies linked individually to installed packages after initial missing-dependency typecheck; corrected check passed.

[01a0fb2c-4458-7671-ac40-a8e12f26a063] executor codex parent verification: Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-19 17:55
---
executor: codex; parent session: 01a0fb2c-4458-7671-ac40-a8e12f26a063; agent: openrouter_resume; starting canonical-endpoint OpenRouter adapter.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a0fb2c-4458-7671-ac40-a8e12f26a063] Registered public OpenRouter adapter validates official effective endpoints, sends no credentials, filters aliases/batch/nontext records and preserves provider canonical metadata. Adapter and shared service regressions pass; public response was verified by implementation agent. Parent independently passed full workspace build and all 3138 tests (5 opt-in live tests skipped), plus focused tests and isolated Chrome desktop/narrow light/dark settings interaction checks. Adversarial review findings fixed. Canonical reconciliation: _memory/basicTruths/systemArchitecture.md, projectScope.md, repoStructure.md; designs/custom-settings-window.md, model-catalog-discovery.md, session-profile-selection.md. Completed isolated branches merged with ancestry; worktrees cleaned. No release/install performed.
<!-- SECTION:FINAL_SUMMARY:END -->

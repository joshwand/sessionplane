---
id: TASK-143.2
title: Carry context length and pricing on model catalog entries
status: Done
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-21 22:34'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
parent_task_id: TASK-143
ordinal: 266152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
With hundreds of similar model IDs, rows need metadata to be told apart. Add optional context length and pricing to ModelCatalogEntry and ModelChoice, filled only from provider metadata. The OpenRouter adapter currently drops both.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 ModelCatalogEntry and ModelChoice carry optional contextLength (tokens) and pricing (input and output per million tokens, USD), runtime-validated at the RPC boundary
- [x] #2 The OpenRouter adapter fills both fields from the endpoint response
- [x] #3 The OpenAI-compatible adapter fills a field only when the server response carries it; absent values are never estimated
- [x] #4 Catalog merge preserves metadata for discovered entries and leaves shipped entries without metadata valid
- [x] #5 Unit tests cover present, absent and malformed metadata
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f13cb7e3-1864-4bad-b66d-535e16fb322b; orchestrator, logging for agent task-143.2 whose worktree predated the task] Implemented on branch worktree-agent-a60723baf334f602b, commit 141167e: optional contextLength and pricing on ModelCatalogEntry and ModelChoice with protocol validators; OpenRouter adapter fills both; OpenAI-compatible adapter fills contextLength from max_model_len only; merge keeps metadata with shipped values winning; RPC zod schema and extension profile parser validate. Orchestrator verified on the branch: tsc clean for protocol, daemon, extension, webview; focused protocol and daemon discovery/settings-catalog tests pass (19 and 70). Not yet verified: full workspace build and suite (data volume has under 400MiB free; the agent run hit ENOSPC in transcript jsonl-tail test), live OpenRouter response shape, adversarial review in progress. Known gap: extension settings-service.ts does not carry the new fields. Not merged.

[f13cb7e3-1864-4bad-b66d-535e16fb322b; orchestrator] Adversarial review (Sonnet) found: models.list result type missing the fields; settings-service passing invalid metadata through to models.discover, where zod rejection disabled live discovery for the profile; float noise in OpenRouter per-million prices; chooseModel writing metadata into user settings; saved/shipped metadata shadowing live values; misplaced doc comment; test gaps. Fixes applied by a Haiku agent in commit f167879 on worktree-agent-a60723baf334f602b. Precedence is now: discovered metadata wins per field, existing entry fills gaps. Orchestrator verified on the branch: tsc clean in protocol, daemon, extension, webview; focused suites pass (protocol 85, daemon discovery+settings-catalog 74, extension settings-service+profile-preferences 63, webview settings 37). Left: full workspace build and suite (blocked on disk space), live OpenRouter shape check, ModelChoice pass-through in the composer path (depends on the TASK-143.1 routing decision), settings picker overlay showing live metadata over saved entries (belongs with TASK-143.3). Not merged.

[f13cb7e3-1864-4bad-b66d-535e16fb322b] Merged as e7ec179 (merge commit, ancestry kept). Full workspace build and suite on the merged commit: protocol 85, session-view 75, transcript 247, webview 1096, daemon 1308 (+5 skipped), extension 706, all passed. Live OpenRouter GET /api/v1/models checked: 476 entries, all with numeric context_length and string pricing.prompt/completion, matching the adapter. Docs reconciled: designs/model-picker.md (Row metadata), designs/model-catalog-discovery.md, basicTruths/systemArchitecture.md.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-21 20:23
---
executor: claude
session: f13cb7e3-1864-4bad-b66d-535e16fb322b
starting: orchestrating; 143.1 and 143.2 delegated to Sonnet agents in separate worktrees
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Model catalog entries and model choices carry optional provider-reported contextLength and pricing (USD per million tokens). OpenRouter supplies both; OpenAI-compatible supplies context length from vLLM max_model_len. Discovered values win per field in the merge; malformed values are rejected at the daemon RPC and dropped by the extension parsers; settings never saves provider metadata. Adversarial review findings fixed before merge. Verified by the full workspace suite on merge commit e7ec179 and a live OpenRouter response check. Session f13cb7e3-1864-4bad-b66d-535e16fb322b.
<!-- SECTION:FINAL_SUMMARY:END -->

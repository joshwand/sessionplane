---
id: TASK-90.4
title: OpenAI-compatible server model-catalog discovery adapter
status: Done
assignee:
  - '@claude'
created_date: '2026-09-27 02:56'
updated_date: '2026-09-27 04:05'
labels: []
dependencies: []
parent_task_id: TASK-90
ordinal: 192152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Add a discovery adapter for OpenAI-compatible model-list endpoints at a user-configured base URL, covering both remote OpenAI-compatible services and local servers such as LM Studio, llama.cpp server, and vLLM, on top of TASK-90's discovery core.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 OpenAI-compatible servers (remote or local, e.g. LM Studio, llama.cpp server, vLLM) expose the same discovery path when they implement a compatible model-list endpoint at a user-configured base URL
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
1. Protocol: optional ProviderProfile.modelDiscovery { kind: 'openai-compatible'; url?: string } (explicit opt-in; no inference from URL or harness). Default url = baseUrl joined with /v1/models (named constant); validate in validateProfile / any zod schema.
2. Extension settings parser (profile-preferences.ts) accepts the field from JSON settings; no settings-UI control in this task.
3. Daemon adapter packages/daemon/src/discovery/openai-compatible.ts: handles profiles whose modelDiscovery.kind is openai-compatible; credential optional (local servers need none; send Bearer when present); parses {data:[{id}]} strictly, ignores malformed items; no canonical (scoped canonical per TASK-90 policy).
4. Tests with fake fetch: LiteLLM-style, LM Studio / llama.cpp / vLLM-style responses, auth header present/absent, malformed body falls back, url override.
5. Service wiring into server/extension out of scope; separate task.

6. Revision after review: default endpoint is baseUrlFor(profile,'codex') with version-segment-aware join via URL parsing; Bearer only sent to origins the profile already uses.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9e10f589-1fe2-4b68-a14b-5dd9f53cf884 worktree agent] Checkpoint 1 (commit d055539): added ProviderProfile.modelDiscovery kind openai-compatible plus validateModelDiscovery and isHttpUrl in packages/protocol/src/providers.ts, and packages/daemon/src/discovery/openai-compatible.ts (buildOpenAiCompatibleModelsUrl and openAiCompatibleDiscoveryAdapter). 22 new daemon tests pass in test/discovery/openai-compatible.test.ts, existing model-discovery.test.ts (16 tests) still pass. Next: extension profile-preferences.ts parsing.

[9e10f589-1fe2-4b68-a14b-5dd9f53cf884 worktree agent] Final: commits d055539 (protocol field + daemon adapter/tests) and 25f17ad (extension parser + protocol validation tests) on branch worktree-agent-afa587272fe393a1e, worktree /Users/dev/work/vsagent/.claude/worktrees/agent-afa587272fe393a1e. pnpm -r build clean. Full suites: protocol 57/57, extension 430/430, daemon 1052 passed/5 skipped (one built-job-lifecycle.test.ts timing flake reproduced as passing in isolation, unrelated to this change: job-supervisor/process-recovery code untouched here). Not wired into server.ts or extension.ts per scope. Architecture/design docs not touched from the worktree per AGENTS.md; orchestrator should reconcile _memory/basicTruths/systemArchitecture.md and _memory/knowledgeBase/designs/ for the new modelDiscovery field and openai-compatible adapter on main after merge.

[9e10f589-1fe2-4b68-a14b-5dd9f53cf884] Merged to main. Adversarial review (Sonnet) found the default URL used baseUrl (Anthropic route on split-route profiles like Z.ai) and that an override url on a foreign host would receive the key; both fixed with tests, plus URL-class parsing (query strings, /V1, /v4, path prefixes). Verified on the branch: pnpm -r build clean; protocol 57/57, extension 430/430, daemon 1060 passed/5 skipped. Open item recorded in design: vsagent.providerProfiles is not workspace-trust restricted. Docs: _memory/knowledgeBase/designs/model-catalog-discovery.md gained an OpenAI-compatible adapter section; systemArchitecture.md provider paragraph already covers discovery at this level, no change needed. Service still not wired into daemon/extension.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 03:44
---
executor: claude
session: 9e10f589-1fe2-4b68-a14b-5dd9f53cf884
starting: delegate OpenAI-compatible /v1/models adapter to worktree agent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added opt-in ProviderProfile.modelDiscovery {kind:'openai-compatible', url?} (protocol validation + extension settings parsing) and a daemon adapter for OpenAI GET /models lists (LiteLLM, LM Studio, llama.cpp, vLLM): codex-route default URL, origin-scoped Bearer credential, strict data[] parsing, scoped canonicals. Not yet registered or wired. Verified: build clean, protocol 57, extension 430, daemon 1060 tests pass. Session 9e10f589-1fe2-4b68-a14b-5dd9f53cf884.
<!-- SECTION:FINAL_SUMMARY:END -->

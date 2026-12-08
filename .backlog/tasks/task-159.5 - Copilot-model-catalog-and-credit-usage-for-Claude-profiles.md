---
id: TASK-159.5
title: Copilot model catalog and credit usage for Claude profiles
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:29Z'
updated_date: '2026-12-08T15:11:25Z'
labels:
  - copilot
  - models
dependencies:
  - TASK-159.3
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 299152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Copilot enables a per-account subset of Claude models (some disabled by policy or plan) and reports credit usage in copilot_usage, which the Claude SDK discards. Users should see the models they can actually use and what a session cost.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The model picker for a Copilot profile lists the models CAPI reports as enabled for Messages
- [x] #2 Disabled models are hidden or marked with the reason CAPI gives
- [x] #3 Per-session Copilot credit usage captured by the proxy is shown in the UI, in units the design confirms
- [x] #4 Slot default models for a Copilot profile are chosen from the enabled catalog
- [x] #5 ModelPricing for Copilot models is filled in USD converted from credits at 0.01 USD per credit (1e9 nano-AIU per credit), with credits shown beside it
- [x] #6 Models refused with model_not_available_for_integrator are marked unavailable in the daemon catalog cache and in the picker
- [x] #7 A models.discover adapter serves the Copilot preset, and a protocol field carries per-session Copilot usage; disabled models either get a disabled field on ModelChoice or are hidden with that choice stated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Proposed, awaiting user decisions (Opus planning agent, session bfc81fa3-bf67-4dea-81e8-9a92c19e3a30). Work on feature/task-159-copilot-inference via subtask worktrees.

Existing: CopilotApiClient.getCatalog/parseCatalog (copilot-capi.ts) already returns enabled and policy-disabled Claude models; copilotModelEnv fills slot defaults from enabled models; the proxy accumulates per-session usage (getUsage) but nothing reads it and it is lost when the proxy closes after its linger. Missing: a models.discover adapter for Copilot, unavailable/disabled fields, refusal tracking, credit pricing, a usage field and UI.

Increments:
1. Live probe: record what /models billing and policy fields carry (needs a gh token).
2. Protocol: ModelCatalogEntry.unavailable, models.list row unavailable, ModelPricing.credits, credit constants and helpers, Session.copilotUsage, static credit table.
3. Daemon CAPI client and proxy: refused-model store tied to the token cache entry, onUsage and onModelRefused callbacks, usage cleanup on revoke, slot overrides naming unavailable models fall back.
4. Daemon discovery adapter for the Copilot preset, plus a cache scope so token change or refusal invalidates the discovery cache.
5. Daemon server wiring: register adapter, skip credential resolution, per-session copilotUsage map, costUsd from credits instead of the SDK estimate.
6. Extension: pass unavailable through composer rows; make sure discovery runs for the Copilot preset without a credential.
7. Webview composer: greyed unavailable rows with reason, credits beside pricing and the spend chip.
8. Webview settings: slot inputs choose from the enabled catalog plus an other option.
9. Live acceptance in VS Code, docs and memory reconciliation, full test gate.
Order: 1 and 2, then 3 with 6, 7, 8 alongside, then 4, then 5, then 9.

User decisions (bfc81fa3-bf67-4dea-81e8-9a92c19e3a30): 1 disabled and integrator-refused models shown greyed with reason, not selectable; 2 credits beside the spend chip in composer and session header, token counts in tooltip, model prices in USD with credits; 3 Copilot session spend is credits x $0.01, the SDK estimate ignored for copilot-proxy runs; 4 per-session Copilot usage PERSISTED to disk across daemon restarts (changes plan step 5); 5 slot overrides naming unavailable models fall back to the first enabled model of the family, settings screen offers enabled models plus other; 6 prices from GitHub's published credit table only (no /models billing or learned prices); 7 run the live /models probe. Increments merge into integration branch task-159.5-integration (worktree .claude/worktrees/task-159.5-int), which merges into the feature branch only with user approval.

Revised decisions (bfc81fa3-bf67-4dea-81e8-9a92c19e3a30, after the /models probe): 6 prices come from /models billing.token_prices (replaces the published-table-only choice); disabled reason is the plain "Disabled by your Copilot plan or policy" (not the plan list).
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope widened per approved design copilot-claude-transport.md section 9.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Integrated on task-159.5-integration (not yet on the feature branch): protocol types a5722fd (ModelUnavailable, ModelPricing.credits, credit constants and helpers, Session.copilotUsage); extension pass-through 2093b80 (unavailable and credits reach composer rows; Copilot discovery already sends models.discover with the full profile and no credential, now tested); webview composer 2207b0b (greyed unselectable unavailable rows sorted last, credits beside USD prices, credits chip beside spend in composer and header); webview settings ccd3f33 (unavailable models listed separately with reason, slot selects of enabled models with Default and Other). Orchestrator checks after merging: protocol 99 passed; extension 818 passed; webview 1217 passed (one run had a single failure in custom-settings.test.tsx remote scope label, which passed alone and in two further full runs; not diagnosed); typecheck clean. Live /models probe (2026-12-06) found per-model credit prices and plan gating in billing; recorded in the Copilot reference doc; price-source decision re-asked. Daemon increments not started.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Daemon increments integrated on task-159.5-integration: CAPI client and proxy hooks 662a5b9 (credit prices from /models billing, policy-disabled and integrator-refused marking with a per-token refusal store and catalogRevision, onUsage and onModelRefused, usage deleted on revoke, slot fallback); usage store 579ef43 (copilot-usage.json in the daemon state dir, debounced atomic writes); discovery adapter f9e6a49 (createCopilotDiscoveryAdapter, unavailable carried through discovery, cacheScope); server wiring 108cc0a (adapter registered, models.discover schema accepts the Copilot profile, usage persisted and on the session summary, Copilot run spend = credits x $0.01 with the SDK estimate ignored, refused models passed to slot fallback). Orchestrator full run on the integration branch: protocol 99, session-view 75, transcript 259, webview 1217, extension 818, daemon 1538 passed with 1 failure (model-shortlist.test.ts profiled resume, ENOTEMPTY removing its temp dir in teardown) that passed in 3 solo runs and 2 full daemon reruns (1539 passed); not diagnosed; typecheck clean. Known gap: usage keyed by session id is not migrated if a session id changes mid-run. Live check in an isolated VS Code on macOS started with a VSIX from the integration branch.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Live check in an isolated VS Code on macOS (VSIX from task-159.5-integration, VS Code GitHub sign-in, individual plan). User checked the picker, credits display and settings screen and reported it looks good. Orchestrator artifact checks: copilot-usage.json in the isolated daemon state dir holds one session with 1 request, 10 input, 66 output and 20338 cache-creation tokens and 2.57625 credits, which equals the /models Haiku 4.5 prices exactly (10x100 + 66x500 + 20338x125 credits per million; cache write at 1.25x input); no GitHub token strings in the state dir. Not evidenced: the daemon log shows a single daemon start (14:46:39Z) before the turn and none after, so the usage-survives-restart check was not exercised live (covered by the server-level restart test only); no model refusal was logged, so integrator-refusal marking is covered by unit tests only.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. Settings picker now greys unavailable models in place like the composer (cdfad95, merged into task-159.5-integration). Orchestrator full run on the integration branch after that merge: protocol 99, session-view 75, transcript 259, webview 1217, daemon 1539 passed and 5 skipped, extension 818; typecheck clean; no failures. User approved merging into feature/task-159-copilot-inference and closing; the merge command was blocked by the executor's permission check, so the merge is pending.

[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] executor: claude. User approved; merged task-159.5-integration into feature/task-159-copilot-inference as 607e6e8 (same tree as the tested integration head). Feature-branch run: protocol 99, session-view 75, transcript 259, daemon 1539 passed and 5 skipped, extension 818, typecheck clean; webview had 1 failure in settings-defaults.test.tsx ("saves only the edited setting", expected false to be true) that passed 3 times alone and in a full webview rerun (1217 passed); not diagnosed. Criterion 6 is checked on unit and server-level tests only; no live refusal was triggered. Memory reconciled on main: copilot-claude-transport.md (Implementation TASK-159.5 section, usage capture, errors, catalog canonical names) and systemArchitecture.md; GitHub Copilot reference doc has the /models billing findings.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-06T09:00:22Z

---

executor: claude
session: bfc81fa3-bf67-4dea-81e8-9a92c19e3a30
starting: research and plan (Opus planning agent) against copilot-claude-transport.md and the feature branch

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bfc81fa3-bf67-4dea-81e8-9a92c19e3a30] Copilot profiles now use the account's real Claude model list: models.discover is served from CAPI /models with prices from billing.token_prices (credits per million tokens, shown with USD at $0.01 per credit); policy-disabled models and models refused with model_not_available_for_integrator are shown greyed and unselectable with a reason in the composer and settings pickers; slot settings choose from enabled models with a logged fallback for unavailable overrides. The proxy reports per-response usage, which the daemon persists across restarts (copilot-usage.json) and publishes as Session.copilotUsage; Copilot run spend is credits x $0.01 instead of the SDK's Anthropic-price estimate, with credits shown beside the spend chip. Verified by unit and server tests, a full workspace run, and a live macOS VS Code check (picker, credits and settings confirmed by the user; usage file matched the listed Haiku 4.5 prices exactly). Not verified live: usage surviving a daemon restart and integrator-refusal marking (tests only). Follow-ups: usage is not migrated if a session ID changes mid-run; two undiagnosed one-off test flakes (daemon model-shortlist temp-dir cleanup, webview settings-defaults). Work is on feature/task-159-copilot-inference, not main.
<!-- SECTION:FINAL_SUMMARY:END -->

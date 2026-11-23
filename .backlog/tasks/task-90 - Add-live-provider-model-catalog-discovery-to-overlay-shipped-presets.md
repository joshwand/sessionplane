---
id: TASK-90
title: Add live provider model-catalog discovery to overlay shipped presets
status: Done
assignee:
  - '@claude'
created_date: '2026-09-27 02:24'
updated_date: '2026-09-27 03:22'
labels:
  - providers
  - models
dependencies: []
ordinal: 187152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Model IDs shipped in packages/protocol/src/provider-presets.ts go stale as providers release and rename models faster than this repo ships releases (the preset file's header comment already documents this). A newly released model such as claude-opus-5-5 can become unreachable via the provider-profile path (Anthropic API, OpenRouter, Z.ai, other OpenAI-compatible servers, Ollama) until the static preset catalogs are hand-updated. Give each ProviderProfile an optional live catalog-discovery path so current model IDs are available without a code change, while keeping the shipped catalog as the offline default when discovery is unavailable or fails. Verified so far: OpenRouter's GET https://openrouter.ai/api/v1/models was confirmed working live and unauthenticated, returning provider-specific ids including anthropic/claude-opus-5.5. Anthropic's GET https://api.anthropic.com/v1/models was reached but returned only an authentication error, so its existence is confirmed while its authenticated response shape is not yet verified. Z.ai's model-list endpoint is unverified.

TASK-90 is now the shared discovery-core increment. It owns the fetch abstraction and provider-adapter interface, the TTL cache, fallback to the shipped preset catalog on failure/timeout/missing credential, and merging discovered entries over the shipped catalog via withCatalogOverrides(). Each provider adapter ships as its own subtask on top of this core: TASK-90.1 (OpenRouter), TASK-90.2 (Z.ai spike), TASK-90.3 (Anthropic), TASK-90.4 (OpenAI-compatible remote/local servers), TASK-90.5 (Ollama-native, optional). This core includes no provider adapter beyond whatever single one is needed to exercise it end to end.

Recommended order: TASK-90 (core) first; then TASK-90.1 (OpenRouter) as the first real adapter, since it is the only endpoint confirmed working today, run in parallel with TASK-90.2 (Z.ai spike) so the spike does not block anything; then TASK-90.3 (Anthropic); then TASK-90.4 (OpenAI-compatible servers); then TASK-90.5 (Ollama-native, optional) last. TASK-89 (settings-UI model pickers) depends on this core task, not on the individual adapter subtasks.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A provider-adapter interface and shared fetch abstraction exist in the daemon package for provider adapters to plug into
- [x] #2 Fetched results are cached with a time-to-live and are not refetched on every lookup within that window
- [x] #3 Discovery failure, timeout, or absence of a usable credential falls back to the shipped preset catalog for that profile without surfacing an error to unrelated code paths
- [x] #4 Discovered entries are merged over the shipped catalog through the existing withCatalogOverrides() in packages/protocol/src/providers.ts rather than replacing it
- [x] #5 A discovered model that has no canonical name recorded in the shipped catalog is handled by an explicit, documented policy rather than silently breaking translateModelId cross-profile fallback; the task records the chosen approach for deriving or assigning canonical names to previously unseen models
- [x] #6 The fetching logic and provider-adapter interface live in the daemon package, not in packages/protocol, since protocol must stay free of Node APIs
- [x] #7 Unit tests cover a successful fetch merging over the shipped catalog, TTL cache reuse, and fallback to the shipped catalog on fetch failure and on missing credential, exercised using whichever single adapter this increment includes to demonstrate the core
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Daemon module packages/daemon/src/model-discovery.ts: CatalogDiscoveryAdapter interface (profile match, fetch via injected FetchLike with AbortSignal timeout, returns ModelCatalogEntry[] with optional canonical), shared fetch abstraction.
2. TTL cache keyed by profile id (+credential presence); injectable clock.
3. discoverCatalog(profile, credential): no adapter / no credential / error / timeout -> shipped profile unchanged, logged not thrown.
4. Merge via withCatalogOverrides; discovered entry with a shipped id keeps shipped canonical/displayName where absent.
5. Canonical policy (user-approved): adapter-declared canonical when provider metadata states it, else profile-scoped canonical "<profileId>:<id>"; dedupe so validateProfile stays valid.
6. Tests with a test-only fake adapter: merge, TTL reuse, fallback on failure, timeout, missing credential, canonical policy.
7. Reconcile systemArchitecture.md and provider design doc.

8. Revision after review: cache key uses a SHA-256 credential fingerprint (not presence); concurrent lookups share one in-flight fetch; whole resolveCatalog degrades to the shipped profile on any error.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[8e4c1148-460e-4488-a78e-e61c4cc84bec] Correction: the description previously claimed the Claude Agent SDK's own supportedModels() list goes stale because @anthropic-ai/claude-agent-sdk is a pinned npm dependency, and that this was why claude-opus-5-5 was unreachable. That premise was verified false: findClaudeExecutable() in packages/daemon/src/runners/claude-sdk.ts (~lines 137-160) deliberately resolves the user's installed `claude` CLI via `command -v claude` and passes it as pathToClaudeCodeExecutable, specifically so the SDK uses the CLI's own bundled model list rather than one tied to the pinned SDK module path. The Claude harness's model catalog therefore comes from the user's installed CLI, not the npm package version, and claude-opus-5-5 was already reachable in vsagent's picker. Description rewritten to drop the SDK/supportedModels() claim entirely; scope is now the provider-presets.ts static catalogs only, which do still go stale as verified. Acceptance criteria required no correction: none referenced supportedModels() or the pinned SDK. The distinct, now-confirmed defect (stale caching of the CLI-derived Claude model list with no invalidation) is tracked separately.

[8e4c1148-460e-4488-a78e-e61c4cc84bec] Split into a shared discovery core (kept as TASK-90) plus one subtask per provider adapter (TASK-90.1 OpenRouter, TASK-90.2 Z.ai spike, TASK-90.3 Anthropic, TASK-90.4 OpenAI-compatible servers, TASK-90.5 Ollama-native), per the project's one-deliverable-per-brief rule. TASK-90's original acceptance criteria #1 (Anthropic/OpenRouter/Z.ai endpoint access), #2 (OpenAI-compatible local servers), #3 (Ollama-native), and #7 (OpenRouter alias/batch filtering) moved to the relevant adapter subtask, reworded per-provider; #10's alias/batch-filtering test clause moved to TASK-90.1 with it. Original #4, #5, #6, #8, #9, and the core portion of #10 remain here. Original #11 (memory/design reconciliation) is superseded by the standard Definition of Done item #2 already present on every increment; no content was dropped, only deduplicated against the DoD. No implementation performed.

[9e10f589-1fe2-4b68-a14b-5dd9f53cf884] Implemented in packages/daemon/src/model-discovery.ts + test/model-discovery.test.ts (branch task-90-discovery-core, merged 4ae6c74). Canonical policy (user-approved): shipped id keeps shipped canonical; new id uses adapter-declared canonical only when provider metadata states it; otherwise or on collision, scopedCanonical() = "<profileId>:<id>", pickable but skipped by cross-profile fallback. Only successes are cached (10 min TTL); failures retry. Adversarial review (Sonnet) found: handles()/merge could reject, no in-flight dedupe, credential-blind cache key; all fixed with tests. Verification: daemon tsc -b clean; full daemon vitest 1019 passed/5 skipped (main baseline 1003). Note: daemon job-supervisor tests fail (26) in a fresh worktree until `pnpm --filter @vsagent/daemon build` produces dist/; not a code defect. Docs: new _memory/knowledgeBase/designs/model-catalog-discovery.md, linked from designs/README.md and the provider paragraph of systemArchitecture.md. No wiring into server/extension yet (TASK-89 and adapter subtasks).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 03:02
---
executor: claude
session: 9e10f589-1fe2-4b68-a14b-5dd9f53cf884
starting: delegate discovery core (interface, fetch, TTL cache, fallback, merge) to a worktree agent
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the daemon-side model-catalog discovery core (CatalogDiscoveryAdapter, injectable DiscoveryFetch with timeout, ModelDiscoveryService with credential-keyed TTL cache and in-flight dedupe, never-throw fallback to the shipped catalog, merge through withCatalogOverrides with a documented canonical-name policy). No real adapter or caller yet. Verified with 16 unit tests via a fake adapter and the full daemon suite (1019 passed), tsc clean. Session 9e10f589-1fe2-4b68-a14b-5dd9f53cf884.
<!-- SECTION:FINAL_SUMMARY:END -->

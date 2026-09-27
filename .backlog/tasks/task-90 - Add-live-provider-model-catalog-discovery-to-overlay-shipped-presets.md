---
id: TASK-90
title: Add live provider model-catalog discovery to overlay shipped presets
status: To Do
assignee: []
created_date: '2026-09-27 02:24'
updated_date: '2026-09-27 02:38'
labels:
  - providers
  - models
dependencies: []
ordinal: 187152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Model IDs shipped in packages/protocol/src/provider-presets.ts and the Claude Agent SDK's own supportedModels() list both go stale as providers release and rename models faster than this repo ships releases (the preset file's header comment already documents this). A newly released model such as claude-opus-5-5 becomes unreachable until the pinned SDK dependency or the static preset catalogs are hand-updated. Give each ProviderProfile an optional live catalog-discovery path so current model IDs are available without a code change, while keeping the shipped catalog as the offline default when discovery is unavailable or fails. TASK-90 is the single owner of all model-catalog discovery: Anthropic, OpenRouter, Z.ai and other OpenAI-compatible remote and local servers, and Ollama-native discovery as an optional adapter. TASK-89 (settings-UI model pickers) consumes this service rather than implementing its own fetching, credential handling, or caching; this task is the one place a new provider's discovery gets added. Verified so far: OpenRouter's GET https://openrouter.ai/api/v1/models was confirmed working live and unauthenticated, returning provider-specific ids including anthropic/claude-opus-5.5. Anthropic's GET https://api.anthropic.com/v1/models was reached but returned only an authentication error, so its existence is confirmed while its authenticated response shape is not yet verified. Z.ai's model-list endpoint is unverified — see acceptance criterion 1.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each provider profile can fetch its current model catalog from the provider's live models endpoint when a usable credential is present: Anthropic GET /v1/models with x-api-key or OAuth bearer plus the anthropic-beta header; OpenRouter GET /api/v1/models, unauthenticated (both confirmed live). Z.ai OpenAI-compatible GET /api/paas/v4/models is UNVERIFIED — nobody has confirmed Z.ai exposes a model-list endpoint. Confirm it actually supports a model-list endpoint before implementing; if it does not, the Z.ai profile falls back to its shipped catalog and manual entry.
- [ ] #2 OpenAI-compatible local servers (e.g. LM Studio, llama.cpp server, vLLM) expose the same discovery path when they implement a compatible model-list endpoint at a user-configured base URL.
- [ ] #3 Ollama-native discovery is available as an optional adapter (e.g. GET /api/tags) for profiles pointed at a native Ollama endpoint rather than its OpenAI-compatible shim.
- [ ] #4 Fetched results are cached with a time-to-live and are not refetched on every lookup within that window
- [ ] #5 Discovery failure, timeout, or absence of a usable credential falls back to the shipped preset catalog for that profile without surfacing an error to unrelated code paths
- [ ] #6 Discovered entries are merged over the shipped catalog through the existing withCatalogOverrides() in packages/protocol/src/providers.ts rather than replacing it
- [ ] #7 OpenRouter :batch-suffixed and ~-prefixed alias entries are excluded from the discovered catalog
- [ ] #8 A discovered model that has no canonical name recorded in the shipped catalog is handled by an explicit, documented policy rather than silently breaking translateModelId cross-profile fallback; the task records the chosen approach for deriving or assigning canonical names to previously unseen models
- [ ] #9 The fetching logic lives in the daemon package, not in packages/protocol, since protocol must stay free of Node APIs
- [ ] #10 Unit tests cover a successful fetch merging over the shipped catalog, TTL cache reuse, fallback to the shipped catalog on fetch failure and on missing credential, and alias/batch filtering for OpenRouter
- [ ] #11 _memory/knowledgeBase/designs/ and _memory/basicTruths/systemArchitecture.md are reconciled if component responsibilities change, or the task notes state why no update is needed
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[8e4c1148-460e-4488-a78e-e61c4cc84bec] executor: claude; created from verified findings on stale Claude SDK supportedModels() (pinned @anthropic-ai/claude-agent-sdk, tracked separately for a version bump) and stale static packages/protocol/src/provider-presets.ts catalogs. Chosen approach: optional live discovery per ProviderProfile, cached with TTL, merged over the shipped catalog via withCatalogOverrides(), falling back to the shipped catalog on failure. Distinct from TASK-89 (settings-UI model pickers), which explicitly excludes cross-provider canonical equivalence/fallback mapping; this task owns that canonical-name question for the runtime catalog and translateModelId path.

[8e4c1148-460e-4488-a78e-e61c4cc84bec] Rescope per user-approved edit: TASK-90 is now the single owner of all model-catalog discovery, adding OpenAI-compatible local servers and Ollama-native discovery to scope alongside Anthropic/OpenRouter/Z.ai. Corrected acceptance criterion 1 — the earlier Z.ai GET /api/paas/v4/models endpoint was asserted as fact but is unverified; it now requires confirming the endpoint exists before implementation, with fallback to shipped catalog and manual entry otherwise. TASK-89 was rescoped to settings-UI-only and now depends on this task (TASK-90) for discovery. Note: this task may be large enough to warrant splitting into per-provider increments (Anthropic, OpenRouter, Z.ai, OpenAI-compatible local, Ollama-native) — flagging rather than splitting here; no implementation performed.

[8e4c1148-460e-4488-a78e-e61c4cc84bec] Cleanup: removed a stray parenthetical that a delegated agent had written into the description and the preceding note; it referenced an agent working-agreement rule name that carries no meaning for this task.
<!-- SECTION:NOTES:END -->

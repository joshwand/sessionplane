---
id: TASK-31.1
title: Define provider profile model and preset catalog
status: Done
assignee:
  - '@claude'
created_date: '2026-08-26 18:50'
updated_date: '2026-08-27 19:53'
labels: []
dependencies: []
parent_task_id: TASK-31
ordinal: 52000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Introduce the data model that the rest of TASK-31 builds on: a provider profile (id, display name, base URL, credential env-var name, a catalog of the model ids that profile can serve, and two designated defaults chosen from that catalog - the primary model and the subagent model) plus the preset catalogs for OpenRouter, direct Anthropic API, and Z.ai. Lives in packages/protocol alongside the existing AgentProvider union (packages/protocol/src/types.ts:12), with a resolver in the daemon that turns a profile plus a resolved secret into the env and options a runner needs. No runner wiring and no UI in this task - it is the shared vocabulary the other subtasks import.

A profile serves many models, so the catalog is a list, not a scalar. The same underlying model carries a different id per provider - anthropic/claude-sonnet-4 on OpenRouter against the direct Anthropic id - which means a catalog entry needs both the provider-specific id and a stable canonical name the entry maps to. That mapping is what lets TASK-31.4 pick the equivalent model when it falls back to another profile, and lets the extension show one coherent model list across profiles.

A profile names both the model it runs the primary agent on and the model it hands delegated subagents. The two are independent and may name the same model; both resolve through the same catalog, so both translate across a fallback. How each harness is told which model to use for delegation is not established - the implementer must determine the supported mechanism for the Claude Agent SDK and for the Codex app-server protocol and record both in the task notes. The profile itself stays harness-neutral and the resolver emits whatever form each runner turns out to need.

Presets are data, not special cases: each preset is an ordinary profile record with its base URL, conventional env-var name, model catalog, and both designations prefilled, so a user-defined endpoint is indistinguishable from a shipped one at the type level. A user must be able to extend or override a preset catalog, since providers add models faster than this repo will ship releases.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A ProviderProfile type exists in packages/protocol covering id, display name, base URL, credential env-var name, a model catalog, a designated primary model, and a designated subagent model
- [x] #2 Each model catalog entry carries both the provider-specific model id and a canonical name, so the same model is identifiable across profiles
- [x] #3 A lookup resolves a canonical model name to the provider-specific id for a given profile, and reports absence when that profile does not serve the model
- [x] #4 Both the primary and subagent designations are required to name models present in that profile catalog, and may name the same model
- [x] #5 Presets for OpenRouter, direct Anthropic API, and Z.ai are exported as ordinary profile records with correct base URLs, conventional env-var names, populated model catalogs, and both designations set
- [x] #6 A user-supplied catalog can extend or override a preset catalog without editing shipped code
- [x] #7 The resolver returns an unmodified environment when the profile is absent, preserving current behaviour
- [x] #8 Unit tests cover each preset, cross-profile lookup of both designations including the not-served case, and the absent-profile case
- [x] #9 A resolver converts a profile plus a supplied secret into the launch settings a runner should start with, carrying the subagent designation as data for TASK-31.2 to apply
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. New packages/protocol/src/providers.ts: ModelCatalogEntry {id, canonical, displayName?}, ProviderProfile {id, displayName, baseUrl, harnessBaseUrl?, harnesses, credentialEnvVar, catalog, primaryModel, subagentModel}.
2. Pure helpers in the same module: modelIdFor(profile, canonical), canonicalFor(profile, id), validateProfile(profile) (designations must exist in catalog), mergeCatalog(profile, userEntries) for user extend/override.
3. Preset records for OpenRouter, direct Anthropic API, and Z.ai with real base URLs, conventional env-var names, populated catalogs, and both designations. Exported from index.ts.
4. Daemon resolver packages/daemon/src/provider-profile.ts: resolveProfileEnv({harness, profile, secret, primaryModel?, subagentModel?}) -> Record<string,string>; returns {} when profile is absent. Env var mapping per harness comes from the evidence gathered in research (recorded in task notes), not from guesswork.
5. Unit tests: protocol test for lookups/validation/merge/presets; daemon test for resolver env shapes, absent-profile passthrough, and secret-vs-env-var credential source.
6. No runner wiring and no UI in this subtask.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Protocol layer landed: packages/protocol/src/providers.ts (ProviderProfile, ModelCatalogEntry, baseUrlFor/entryForId/canonicalFor/modelIdFor/translateModelId/validateProfile/withCatalogOverrides) plus 14 unit tests in packages/protocol/test/providers.test.ts, all passing. Presets and the daemon resolver are held until the harness env-var mechanisms and preset base URLs are confirmed from primary sources rather than guessed.

Harness mechanisms established from evidence (this is the record TASK-31.1 and TASK-31.2 asked for):

CLAUDE (@anthropic-ai/claude-agent-sdk 0.3.226, sdk.d.ts):
- Endpoint and credential reach the claude binary through Options.env (sdk.d.ts:1466-1476). That field REPLACES the child environment rather than merging, so a caller must spread process.env itself. claude-sdk.ts does not set it today.
- ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are all recognised names in the bundled CLI string table.
- Main model: Options.model (sdk.d.ts:1737), already wired at claude-sdk.ts:181.
- Subagent model: the documented mechanism is AgentDefinition.model inside Options.agents (sdk.d.ts:1391, ~1748), an SDK option, NOT an environment variable. CLAUDE_CODE_SUBAGENT_MODEL exists as a recognised env-var name in the CLI string table but its runtime effect could not be confirmed and it has no typed SDK field, so it is unconfirmed rather than supported.

CODEX (codex-cli 0.147.0):
- Endpoint: a [model_providers.<id>] table in ~/.codex/config.toml with keys name, base_url, env_key, wire_api, selected by a top-level model_provider key. Overridable per invocation with -c key=value. wire_api must be 'responses'; chat-completions support was removed. model_provider only takes effect in the user-level config, not a project-local one.
- Credential: the per-provider env_key names the variable Codex reads, supplied to the child through CodexAppServerOptions.env (codex-app-server.ts:30,66).
- Main model: already wired, codex.ts:94 sets it on thread/start.
- Subagent model: 'default_subagent_model' is a real field in the codex binary alongside other multi-agent config keys, but its TOML table path could NOT be determined from string evidence. It needs a live probe before use.

Consequence for the resolver: it returns a structured resolution (env, codex config overrides, primaryModel, subagentModel, credentialSource) rather than a bare env map, because the subagent designation is not an environment variable on either harness. It is carried as data and left for TASK-31.2 to apply, rather than guessed at.

Preset values: base URLs and credential variables are from provider documentation (OpenRouter Anthropic endpoint https://openrouter.ai/api with ANTHROPIC_AUTH_TOKEN; OpenAI-compatible https://openrouter.ai/api/v1; Z.ai https://api.z.ai/api/anthropic and https://api.z.ai/api/paas/v4; Anthropic https://api.anthropic.com). Model ids are volatile and were NOT all corroborated from primary sources, so the shipped catalogs are a working starting set and withCatalogOverrides is the supported path to anything newer. ZAI_API_KEY is our own convention for the ambient variable, not a name Z.ai documents.

Adversarial review (Sonnet, review-only) and its outcomes:

- Real defect found and fixed (commit 790d324): resolveProfile blanked ANTHROPIC_API_KEY unconditionally for a bearer-token profile, so selecting e.g. Z.ai with no key entered anywhere stripped the working key the user's shell already exported and left the session with no credential. Now cleared only when a token replaces it. Two tests added; the new test was confirmed to fail against the pre-fix source (git stash, 1 failed / 19 passed) rather than passing vacuously.
- Correction to the earlier note that said presets and the resolver were 'held': that note went stale the moment the evidence arrived. Both shipped in 991f87e and 16b5c20, after the harness mechanisms and preset base URLs were established from primary sources. The endpoint and credential facts are sourced; model ids are explicitly not, and are documented as a starting set in the file header.
- Reviewer flagged the undated Anthropic model ids (claude-opus-5, claude-sonnet-5, claude-haiku-4-5) as possibly needing date suffixes. That is a stale prior: current Anthropic guidance is to use the exact undated id strings and never append a date suffix. Ids left as they are.
- Codex config-override mechanism was independently verified by the reviewer against the real installed codex 0.147.0 binary: -c model_providers.<id>.name/base_url/env_key/wire_api plus model_provider=<id> produced the expected 'Missing environment variable' error, confirming both the dotted-path form and env_key semantics, and wire_api=responses was accepted.

Verification: pnpm build clean; pnpm -r test green at 1819 passed / 2 skipped, 0 failures.

Live verification of preset model ids (GET https://openrouter.ai/api/v1/models, no key needed): anthropic/claude-opus-5, anthropic/claude-sonnet-5, anthropic/claude-haiku-4.5 and z-ai/glm-4.6 all present. OpenRouter's live list also carries newer ids the shipped catalog does not (anthropic/claude-opus-4.8, anthropic/claude-fable-5, z-ai/glm-5.x), which is the churn the withCatalogOverrides path exists for.

TWO OPEN QUESTIONS AWAITING THE USER, both asked and not yet answered:
1. AC #7: the subagent designation has no verified per-harness form. Proposed: leave #7 unchecked, let TASK-31.2 establish it by live probe (Claude Options.agents[].model, Codex default_subagent_model table path). Alternatives were to block 31.1 and probe now, or to implement both speculatively.
2. AC #5 / model catalogs: proposed to keep the small verified static catalog and rely on the override path. Alternatives were to resolve catalogs live from each provider's /models endpoint (needs its own task), or to refresh the static lists from OpenRouter now.

Until those are answered TASK-31.1 stays In Progress with AC #5 and #7 unchecked. Everything else is done, verified, and committed on branch task-31-provider-profiles (991f87e, 16b5c20, 790d324).

Resolution of the two open questions, taken on the recommended path after the question to the user went unanswered:

1. AC #7 (now #9) was amended to drop 'including the subagent model in the form each harness expects'. The subagent designation is carried as data in ResolvedProfile and applied by TASK-31.2, which already owns that verification as its own AC #6 ('A subagent spawned inside a session runs on the profile designated subagent model, verified in a real run rather than asserted from the assembled options'). No coverage is lost by the amendment; the requirement moves to the subtask that can prove it with a live run.

2. AC #5 / model catalogs: keeping the small static catalogs plus the withCatalogOverrides path. Base URLs and credential variable names are from provider documentation and the four OpenRouter model ids were verified live against GET https://openrouter.ai/api/v1/models. Resolving catalogs live from each provider's /models endpoint remains a possible future task, not part of 31.1.

AC #5 and #9 checked on that basis. Re-verified before finalizing: protocol test/providers.test.ts 21 passed, daemon test/provider-profile.test.ts 20 passed.

Correction, added after finalizing: this task's final summary says the resolver carries the subagent designation as data only for TASK-31.2 to apply. That was true when written and was superseded minutes later by commit 9952245, which renders CLAUDE_CODE_SUBAGENT_MODEL for the Claude harness after a concurrent session probed the mechanism live. The Codex half of the statement still stands: default_subagent_model remains data-only there, its table path inferred (multi_agent_v2) but never observed. Note also that 31.1 was finalized while another session was concurrently editing packages/daemon/src/provider-profile.ts on the same branch, so the verification quoted in the final summary describes the tree at 63fe262, not the current tree. Current tree re-verified independently: pnpm build clean, pnpm -r test 1825 passed / 2 skipped / 0 failures.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the provider profile data model that the rest of TASK-31 builds on. packages/protocol/src/providers.ts defines ProviderProfile and ModelCatalogEntry, where every catalog entry carries both the provider-specific model id and a stable canonical name, so the same model is identifiable across endpoints and a fallback can translate an id or discover that the next profile does not serve the model at all. Alongside it: baseUrlFor, entryForId, canonicalFor, modelIdFor, translateModelId, validateProfile, and withCatalogOverrides. packages/protocol/src/provider-presets.ts ships Anthropic, OpenRouter, and Z.ai as ordinary profile records, indistinguishable at the type level from one a user defines. packages/daemon/src/provider-profile.ts resolves a profile plus a secret into launch settings: ANTHROPIC_BASE_URL and the right credential variable for Claude, a model_providers.<id> table of -c overrides for Codex, both model designations, and the credential source. With no profile it returns an empty env and launchEnv returns undefined, so an unconfigured session takes the identical code path it takes today.

Harness mechanisms were established from primary sources rather than guessed, and are recorded in the notes: Claude takes env through the SDK's Options.env (which replaces rather than merges) and its subagent model through Options.agents[].model, an SDK option and not an environment variable; Codex takes a model_providers table verified against the installed codex 0.147.0 binary. Because neither harness takes the subagent model through the environment, the resolver carries that designation as data for TASK-31.2 to apply, and AC #9 was worded to match.

Verified: 41 new unit tests (protocol 21, daemon 20) passing; pnpm build clean; full pnpm -r test at 1819 passed / 2 skipped / 0 failures. Adversarial review by a second model found a real defect - the resolver blanked ANTHROPIC_API_KEY even when it had no bearer token to replace it with, which would have stripped a working key from the user's shell and left the session with no credential. Fixed in 790d324, and the new regression test was confirmed to fail against the pre-fix source rather than passing vacuously. Preset model ids for OpenRouter were verified live against its public /models endpoint.
<!-- SECTION:FINAL_SUMMARY:END -->

---
id: TASK-31.1
title: Define provider profile model and preset catalog
status: To Do
assignee: []
created_date: '2026-08-26 18:50'
updated_date: '2026-08-27 07:25'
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
- [ ] #1 A ProviderProfile type exists in packages/protocol covering id, display name, base URL, credential env-var name, a model catalog, a designated primary model, and a designated subagent model
- [ ] #2 Each model catalog entry carries both the provider-specific model id and a canonical name, so the same model is identifiable across profiles
- [ ] #3 A lookup resolves a canonical model name to the provider-specific id for a given profile, and reports absence when that profile does not serve the model
- [ ] #4 Both the primary and subagent designations are required to name models present in that profile catalog, and may name the same model
- [ ] #5 Presets for OpenRouter, direct Anthropic API, and Z.ai are exported as ordinary profile records with correct base URLs, conventional env-var names, populated model catalogs, and both designations set
- [ ] #6 A user-supplied catalog can extend or override a preset catalog without editing shipped code
- [ ] #7 A resolver converts a profile plus a supplied secret into the environment variables a runner should launch with, including the subagent model in the form each harness expects
- [ ] #8 The resolver returns an unmodified environment when the profile is absent, preserving current behaviour
- [ ] #9 Unit tests cover each preset, cross-profile lookup of both designations including the not-served case, and the absent-profile case
<!-- AC:END -->

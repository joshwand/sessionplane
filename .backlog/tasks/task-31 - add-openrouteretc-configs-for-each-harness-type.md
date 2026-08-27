---
id: TASK-31
title: add openrouter/etc configs for each harness type
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-26 05:14'
updated_date: '2026-08-27 19:48'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Today a session is locked to whatever auth the local CLI already has: the Claude runner goes through @anthropic-ai/claude-agent-sdk shelling out to the resolved `claude` binary (packages/daemon/src/runners/claude-sdk.ts), and Codex is a `codex app-server` child process (packages/daemon/src/runners/codex-app-server.ts). Neither is passed an API key or a base URL, so there is no way to run a harness against OpenRouter, the direct Anthropic API, or any other endpoint, and no way to keep working once the subscription quota is exhausted.

This task introduces provider profiles: a named bundle of endpoint, credential reference, and the catalog of models that endpoint serves. The core mechanism is generic (any base URL plus key plus catalog), with shipped presets for OpenRouter, the direct Anthropic API, and Z.ai so the common cases are one click. Each harness gets a primary profile and an ordered fallback list, and when a run fails with quota or usage-limit exhaustion the daemon retries on the next profile automatically rather than surfacing a dead session.

A profile serves many models, not one. The same underlying model also carries a different id per provider - anthropic/claude-sonnet-4 on OpenRouter against the direct Anthropic id - so catalog entries map a provider-specific id to a canonical name. That mapping does double duty: it drives a coherent model picker across profiles, and it lets fallback run the equivalent model on the next endpoint instead of passing an id that endpoint will reject.

From that catalog a profile designates two models: the one the primary agent runs on and the one handed to delegated subagents. Delegation is where token spend concentrates, so the subagent designation belongs to the profile rather than being inherited from the main model - a cheap endpoint is often worth using for fan-out even when the main loop stays on the expensive one. The two designations are independent and may name the same model, both resolve through the catalog, and both therefore translate across a fallback.

Credentials are stored in VS Code SecretStorage (OS keychain) and never written to settings.json; if no stored secret is found for a profile, the ambient environment variable named by the profile is used instead, so an already-configured shell keeps working.

Design note: the current provider model is a hardcoded two-way split - the `AgentProvider` union in packages/protocol/src/types.ts:12 and two separate factory fields on DaemonServer (packages/daemon/src/server.ts:290-297). Profiles should attach to a real harness abstraction rather than widening that union again. The existing vsagent.claude.defaultModel and vsagent.codex.defaultModel settings (packages/extension/src/preferences.ts:19-22) become the primary designation of the default profile rather than a parallel mechanism.

Quota detection and retry semantics overlap with TASK-32; TASK-31 owns the profile switch, TASK-32 owns the broader timeout and backoff behaviour. Spend and quota display wording is TASK-23 and out of scope here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Presets for OpenRouter, direct Anthropic API, and Z.ai are selectable without the user typing a base URL
- [ ] #2 A profile API key entered by the user is stored in VS Code SecretStorage and never appears in settings.json or any log line
- [ ] #3 When no secret is stored for a profile, the environment variable named by that profile is used, and a session started this way behaves identically
- [ ] #4 Each harness accepts an ordered fallback list of profiles, and a run that fails with a quota or usage-limit error is automatically retried on the next profile
- [ ] #5 Automatic fallback is visible to the user: the session records which profile it actually ran on and why it switched
- [ ] #6 Fallback stops rather than looping when every profile in the list is exhausted
- [ ] #7 A session with no configured profile behaves exactly as it does today, using the local CLI existing auth
- [ ] #8 Model ids are mapped across profiles by canonical name, so a fallback runs the equivalent model rather than passing an id the next provider does not recognise
- [ ] #9 A provider profile is defined by name, base URL, credential reference, and a model catalog, and is expressible for both the Claude and Codex harnesses
- [ ] #10 A profile declares a catalog of model ids it can serve plus two designations drawn from it, the primary model and the subagent model, and the user can pick either from the catalog of the active profile
- [ ] #11 Delegated subagent work runs on the profile designated subagent model, in whatever form the harness expects, and the primary agent runs on the primary model
<!-- AC:END -->

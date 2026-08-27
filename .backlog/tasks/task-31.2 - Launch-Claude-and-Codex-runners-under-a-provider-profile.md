---
id: TASK-31.2
title: Launch Claude and Codex runners under a provider profile
status: In Progress
assignee:
  - '@claude'
created_date: '2026-08-26 18:50'
updated_date: '2026-08-27 19:48'
labels: []
dependencies:
  - TASK-31.1
parent_task_id: TASK-31
ordinal: 53000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Wire the profile resolver from TASK-31.1 into both runners so a session can actually run against a non-subscription endpoint, on the models that profile designates.

Codex is the straightforward side: the child process already receives `{ ...process.env, ...options.env }` (packages/daemon/src/runners/codex-app-server.ts:66), so the resolved profile env merges in there. Claude is the open question - it runs through the Agent SDK query() call (packages/daemon/src/runners/claude-sdk.ts:200) rather than a process this code spawns, so the implementer needs to establish how environment reaches the underlying `claude` binary and record the answer in the task notes. If the SDK offers no supported path, raise it rather than reaching around the SDK.

The same question applies to the subagent designation: the mechanism for telling each harness which model to use for delegated work is unestablished, and TASK-31.1 leaves it to be determined here. Find the supported path for each harness rather than inferring one from an env var name that looks plausible.

Verification must include a real run against one non-subscription endpoint, not just a unit test asserting the env was assembled.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Codex session launched with a profile reaches the profile base URL using the resolved credential
- [ ] #2 A Claude session launched with a profile reaches the profile base URL, or the task records why the SDK makes that impossible
- [ ] #3 Sessions started without a profile launch with an unchanged environment and existing behaviour is unaffected
- [ ] #4 Credentials never appear in debug runner output or any log line
- [ ] #5 A real end-to-end run against one non-subscription endpoint is demonstrated, not just asserted in a unit test
- [ ] #6 A subagent spawned inside a session runs on the profile designated subagent model, verified in a real run rather than asserted from the assembled options
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Live probes before wiring (no guessed mechanisms): (a) confirm codex app-server honors -c config overrides (model_providers table + model_provider) by starting a thread against OpenRouter with OPENROUTER_API_KEY; (b) confirm how env reaches the claude binary through the Agent SDK (Options.env replaces, so launchEnv spread) and establish the working subagent-model mechanism (Options.agents[].model vs CLAUDE_CODE_SUBAGENT_MODEL) with a real run. Record both answers in notes.
2. Plumb a profile into RunnerStartOptions as the resolved form: server.ts resolves {profile, secret} via resolveProfile and hands ResolvedProfile to the runner.
3. Claude runner: set sdkOptions.env via launchEnv, model from resolved.primaryModel when no explicit model, subagent mechanism per probe 1b.
4. Codex runner: pass resolved.env into CodexAppServerOptions.env and configOverrides as -c args on the app-server spawn (per probe 1a).
5. Protocol: extend sessions.create params so a caller can supply a profile plus secret; absent profile leaves every code path unchanged.
6. Tests per runner (env/args assembly, absent-profile passthrough, no credential in debug output), then a demonstrated real end-to-end run against OpenRouter.
7. Full build + pnpm -r test at the end.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Codex probe (live, codex 0.147.0, real OpenRouter turn): -c is accepted after the app-server subcommand identically to the top level. Full override set (model_providers.orprobe.name/base_url/env_key/wire_api=responses + model_provider=orprobe + model=z-ai/glm-4.6) produced thread/start reporting modelProvider=orprobe and a completed turn answering PROBE-OK; deleting OPENROUTER_API_KEY from the child env alone failed the turn with 'Missing environment variable: OPENROUTER_API_KEY', proving the provider table and env_key were honored. model composes per-thread via thread/start params with a custom model_provider active. default_subagent_model is accepted as a -c key without error; binary strings suggest (not confirm) its table is multi_agent_v2. Probe scripts left in /tmp/codex-probe.

Wiring landed (f52fca1): sessions.create carries profile+profileSecret; server.ts validates, resolves once, logs credentialSafeSummary (names only); RunnerStartOptions.profile carries the ResolvedProfile; ClaudeSdkRunner sets Options.env via launchEnv (unset when unprofiled, preserving SDK env inheritance); CodexRunner passes env overlay + configOverrides to the transport, which renders them via appServerArgs. 5 new tests in test/runner-profile-wiring.test.ts; pnpm build clean.

Claude probe (live, SDK 0.3.226 against OpenRouter): Options.env with ANTHROPIC_BASE_URL=https://openrouter.ai/api + ANTHROPIC_AUTH_TOKEN produced a real completed run (init model anthropic/claude-haiku-4.5, apiKeySource none, nonzero cost); the same run without the token failed 401, proving it authenticated against OpenRouter. Options.env REPLACES the child env per the sdk.d.ts doc comment. Subagent model: BOTH mechanisms work — Options.agents[].model for a defined agent, and CLAUDE_CODE_SUBAGENT_MODEL in the child env for built-in agent types with no agents option; each was confirmed from the subagent's own transcript (message.model = the configured string; transcripts live at <session>/subagents/agent-*.jsonl, not inline in the session jsonl). CLAUDE_CODE_SUBAGENT_MODEL is therefore the chosen mechanism (covers built-in types) and the resolver now renders it for the Claude harness (commit 9952245). Codex default_subagent_model stays data-only: its table path is only inferred (multi_agent_v2) from adjacent binary strings, not observed. Probe scripts in /tmp/claude-sdk-probe.
<!-- SECTION:NOTES:END -->

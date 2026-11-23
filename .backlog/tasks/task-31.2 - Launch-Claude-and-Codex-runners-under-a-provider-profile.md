---
id: TASK-31.2
title: Launch Claude and Codex runners under a provider profile
status: Done
assignee:
  - '@claude'
created_date: '2026-08-26 18:50'
updated_date: '2026-08-27 20:10'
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
- [x] #1 A Codex session launched with a profile reaches the profile base URL using the resolved credential
- [x] #2 A Claude session launched with a profile reaches the profile base URL, or the task records why the SDK makes that impossible
- [x] #3 Sessions started without a profile launch with an unchanged environment and existing behaviour is unaffected
- [x] #4 Credentials never appear in debug runner output or any log line
- [x] #5 A real end-to-end run against one non-subscription endpoint is demonstrated, not just asserted in a unit test
- [x] #6 A subagent spawned inside a session runs on the profile designated subagent model, verified in a real run rather than asserted from the assembled options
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

Wiring landed (822880c): sessions.create carries profile+profileSecret; server.ts validates, resolves once, logs credentialSafeSummary (names only); RunnerStartOptions.profile carries the ResolvedProfile; ClaudeSdkRunner sets Options.env via launchEnv (unset when unprofiled, preserving SDK env inheritance); CodexRunner passes env overlay + configOverrides to the transport, which renders them via appServerArgs. 5 new tests in test/runner-profile-wiring.test.ts; pnpm build clean.

Claude probe (live, SDK 0.3.226 against OpenRouter): Options.env with ANTHROPIC_BASE_URL=https://openrouter.ai/api + ANTHROPIC_AUTH_TOKEN produced a real completed run (init model anthropic/claude-haiku-4.5, apiKeySource none, nonzero cost); the same run without the token failed 401, proving it authenticated against OpenRouter. Options.env REPLACES the child env per the sdk.d.ts doc comment. Subagent model: BOTH mechanisms work — Options.agents[].model for a defined agent, and CLAUDE_CODE_SUBAGENT_MODEL in the child env for built-in agent types with no agents option; each was confirmed from the subagent's own transcript (message.model = the configured string; transcripts live at <session>/subagents/agent-*.jsonl, not inline in the session jsonl). CLAUDE_CODE_SUBAGENT_MODEL is therefore the chosen mechanism (covers built-in types) and the resolver now renders it for the Claude harness (commit 5014d80). Codex default_subagent_model stays data-only: its table path is only inferred (multi_agent_v2) from adjacent binary strings, not observed. Probe scripts in /tmp/claude-sdk-probe.

Real end-to-end demonstration through the daemon (not unit tests), against HEAD with both wiring commits, driven by a WebSocket RPC client (/tmp/vsagent-e2e/client.mjs):
- Claude harness: sessions.create with provider claude, OPENROUTER_PRESET (subagentModel overridden to anthropic/claude-sonnet-5), profileSecret from SecretStorage-equivalent input. Reply E2E-OK recorded in the session transcript with message.model anthropic/claude-haiku-4.5. Daemon log line shows names only: "session profile 'openrouter' for claude: sets ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, CLAUDE_CODE_SUBAGENT_MODEL (credential from secret)".
- Subagent in the same session: sidecar subagents/agent-ab742f6edee8fdb14.jsonl shows message.model anthropic/claude-sonnet-5 (the designated subagent model, distinct from the main turn's haiku) answering 2+2=4.
- Codex harness: sessions.create with provider codex, model z-ai/glm-4.6, same profile. Codex rollout records model z-ai/glm-4.6, model_provider openrouter, and the E2E-OK reply.
- Credential hygiene: grep of every captured daemon/client log for the literal key value: 0 matches.
- The run also caught a stale-daemon hazard (first daemon instance predated the wiring commits and was rebuilt underneath mid-run), resolved by restarting on current HEAD; and an environment-only codex exit 126 from an asdf shim shadowing /opt/homebrew/bin/codex, fixed by PATH for the test daemon, no repo change.

Full workspace verification run by the orchestrator directly: pnpm build clean, pnpm -r test 1825 passed / 2 skipped / 0 failures (protocol 45, session-view 73, transcript 211, webview 777, daemon 459, extension 260).

Adversarial review (Sonnet, read-only, against 822880c+5014d80) outcomes:
- Real gap found and fixed (05f54a7): sessions.resume dropped the profile entirely — a profiled session that exited and was resumed silently reverted to ambient auth, with no error and no log line. resume now accepts the same profile/profileSecret params as create, resolved by one shared helper; a resume without them takes the unchanged path. 3 new RPC-level tests in test/profile-rpc.test.ts, including one asserting the harness-mismatch rejection never echoes the secret. Resume does not re-default the model from the profile: the session already has one on record.
- Reviewer confirmed: unprofiled create path unchanged (AC #3 supported); every log/error path touched carries variable names, never values (AC #4 supported by static trace, plus the e2e grep of live daemon output found 0 occurrences of the key); wiring tests are not vacuous; no stale comments.
- Reviewer noted CLAUDE_CODE_SUBAGENT_MODEL and ANTHROPIC_BASE_URL are still set when the credential resolves to missing. That matches the deliberate 31.1 design (the endpoint is set, auth fails loudly rather than silently running on the wrong endpoint) — kept as-is.
- Known remaining scope note: Codex delegated-work model designation stays data-only (config path unconfirmed); the Codex e2e verified endpoint/credential/model, and AC #6's real-run verification was done on the Claude harness.
Post-fix verification: pnpm build clean; pnpm -r test 1828 passed / 2 skipped / 0 failures.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Both runners now launch under a provider profile, demonstrated end-to-end against OpenRouter through the real daemon. sessions.create and sessions.resume accept a profile plus its secret; the daemon validates against the session's harness, resolves once through one shared helper, logs variable names only, and hands the runner the resolved form. Claude receives it as Options.env merged over the daemon's environment (the SDK replaces the child env, so an unprofiled session leaves the option unset and keeps inheritance); Codex receives a credential env overlay plus -c model_providers overrides after the app-server subcommand. The subagent designation renders as CLAUDE_CODE_SUBAGENT_MODEL for Claude; for Codex it stays data-only because default_subagent_model's config table path is unconfirmed and a guessed key would silently run delegated work on the wrong model.

Every mechanism was established by live probe before wiring, and every AC is backed by a real run, not assembled-options assertions: a Claude session answered E2E-OK on anthropic/claude-haiku-4.5 via OpenRouter and its delegated subagent ran on the designated anthropic/claude-sonnet-5 (read from the sidecar transcript); a Codex session answered E2E-OK on z-ai/glm-4.6 with model_provider openrouter in its rollout; grep of all captured daemon output for the key value found 0 matches; negative controls (missing token → 401, deleted env var → 'Missing environment variable') proved both runs genuinely authenticated against OpenRouter.

Adversarial review found one real regression — sessions.resume dropped the profile, silently reverting a resumed session to ambient auth — fixed in 05f54a7 with RPC-level tests, since the daemon never persists the credential and the client must send it again. Verification: pnpm build clean, pnpm -r test 1828 passed / 2 skipped / 0 failures. Commits 822880c, 5014d80, 05f54a7.
<!-- SECTION:FINAL_SUMMARY:END -->

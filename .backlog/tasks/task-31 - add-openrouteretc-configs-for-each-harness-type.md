---
id: TASK-31
title: add openrouter/etc configs for each harness type
status: Done
assignee:
  - '@claude'
created_date: '2026-08-26 05:14'
updated_date: '2026-11-29 06:41'
labels: []
dependencies: []
ordinal: 70000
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
- [x] #5 Automatic fallback is visible to the user: the session records which profile it actually ran on and why it switched
- [x] #6 Fallback stops rather than looping when every profile in the list is exhausted
- [ ] #7 A session with no configured profile behaves exactly as it does today, using the local CLI existing auth
- [x] #8 Model ids are mapped across profiles by canonical name, so a fallback runs the equivalent model rather than passing an id the next provider does not recognise
- [ ] #9 A provider profile is defined by name, base URL, credential reference, and a model catalog, and is expressible for both the Claude and Codex harnesses
- [ ] #10 A profile declares a catalog of model ids it can serve plus two designations drawn from it, the primary model and the subagent model, and the user can pick either from the catalog of the active profile
- [x] #11 Delegated subagent work runs on the profile designated subagent model, in whatever form the harness expects, and the primary agent runs on the primary model
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
## Re-check against the finished TASK-31.4 (2026-08-29)

Checked, on TASK-31.4's verification evidence (see its notes for the test names and run output):
- AC5 (fallback visible: which profile it ran on and why it switched) — TASK-31.4 AC3. activeProfileId and profileHistory are published and now persist across a daemon restart in ~/.vsagent/profile-fallback-history.json; the reason for each switch is the prose statusDetail on each record. Alex accepted prose over a structured fromProfileId field.
- AC6 (stops rather than loops when every profile is exhausted) — TASK-31.4 AC4. The chain-exhaustion test asserts no third attempt, a terminal error status, and a statusDetail naming the exhaustion.
- AC8 (model ids mapped by canonical name across profiles) — TASK-31.4 AC7, proven at both the pure-resolver and RPC layers, including skipping a profile that cannot serve an equivalent.
- AC11 (delegated subagent work runs on the profile's designated subagent model) — TASK-31.2 AC6 verified this in a real run; TASK-31.4 AC7 additionally covers the second hop, translating the live subagent designation rather than the entry's declared default.

NOT checked:
- AC4 (a run failing with a quota or usage-limit error is automatically retried on the next profile) — the fallback mechanism is built and fully tested, but the 2026-08-29 live probe showed a real exhausted OpenRouter key answers with HTTP 403 'Key limit exceeded', which classifies as 'other' and does not trigger the retry. The gap is recorded on TASK-32. This is the same reason TASK-31.4's AC2 is unchecked, and the two should be checked together.

ACs 1, 2, 3, 7, 9 and 10 belong to TASK-31.1, TASK-31.2 and TASK-31.3, all three Done with their own acceptance criteria checked. They are left unchecked here only because this pass verified TASK-31.4's surface and did not re-verify theirs; they need a short confirmation pass before TASK-31 itself moves to a terminal status.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Current completion/remaining reconciliation: TASK-44/53/63 are Done and integrated (environment/SecretStorage overlays, CLI-first picker, workspace command split). TASK-31 remains unfinished. Confirmed in current extension sources: fallbackProfiles is parsed in profile-preferences.ts, but create/resume do not send profileFallbacks to the daemon. AC4 therefore still lacks extension-to-daemon fallback-chain wiring and per-entry credential/environment resolution, independently of the TASK-32 quota-classification gap. TASK-31.5 still needs CLI-row model display (AC3) and creation-to-restart persistence coverage (AC6). TASK-31.7 remains the separate running-session profile switch feature. No parent acceptance boxes were inferred from the six completed tasks.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: closed by owner decision with ACs 1-4, 7, 9 and 10 unticked. ACs 1, 2, 3, 7, 9, 10 belong to Done children 31.1-31.3 but were not re-verified in this pass. AC4 (automatic retry end to end) is not met: the extension does not send profileFallbacks (TASK-142) and HTTP 403 'Key limit exceeded' is not classified as quota (TASK-32). Remaining children: 31.8 (switch between agents), 31.12 (optional credentialEnvVar default), 31.13 (keep typed key on failed save); picker follow-up TASK-146.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Provider profiles delivered across children: profile model and presets (31.1), runner launch under a profile (31.2), settings and SecretStorage key entry (31.3), daemon quota fallback with canonical model translation (31.4), picker at session start (31.5), active profile in the session UI (31.6), live profile switch (31.7), and fixes 31.9-31.11. Not met: AC4, automatic retry end to end, because the extension does not send fallback profiles (TASK-142) and 403 quota is unclassified (TASK-32). ACs 1, 2, 3, 7, 9, 10 were not re-verified against their Done children. Open children: 31.8, 31.12, 31.13.
<!-- SECTION:FINAL_SUMMARY:END -->

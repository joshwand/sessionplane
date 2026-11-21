---
id: TASK-31.10
title: Provider profiles with no authentication for local proxies
status: Done
assignee:
  - '@claude'
created_date: '2026-09-29 05:34'
updated_date: '2026-11-21 02:07'
labels: []
dependencies: []
parent_task_id: TASK-31
type: bug
ordinal: 215152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A profile pointing at an unauthenticated endpoint (for example a local LiteLLM proxy without master_key) has no credential, so resolveProfile in packages/daemon/src/provider-profile.ts sets ANTHROPIC_BASE_URL but no ANTHROPIC_AUTH_TOKEN/ANTHROPIC_API_KEY. The claude CLI then refuses with 'Not logged in - please run /login' on machines without a claude.ai login (and on logged-in machines would send the OAuth token to the proxy). Profile validation also rejects an empty credentialEnvVar. Add an explicit 'No authentication' option on profiles that sends a fixed placeholder token and needs no key entry.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A profile can be marked as requiring no authentication in the settings UI and in vsagent.providerProfiles JSON
- [x] #2 A no-auth profile launches the Claude harness with a placeholder ANTHROPIC_AUTH_TOKEN and ANTHROPIC_API_KEY cleared, and the Codex harness with a placeholder in its env_key variable
- [x] #3 A no-auth profile is never reported as missing a credential in the session-creation or composer pickers and the settings UI hides key entry for it
- [x] #4 Profiles without the option behave exactly as before, including the missing-credential warning
- [x] #5 The placeholder value is a named constant and is not treated as a secret
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[claude-31.10-implementer] Checkpoint 1 done (commit fc91a5c): protocol adds ProviderProfile.noAuth?, NO_AUTH_CREDENTIAL_PLACEHOLDER, DEFAULT_NO_AUTH_CREDENTIAL_ENV_VAR, validateProfile allows empty credentialEnvVar when noAuth. daemon provider-profile.ts: resolveCredential returns placeholder+source 'none' for noAuth; resolveProfile clears ANTHROPIC_API_KEY and uses default env_key for Codex when credentialEnvVar empty. Tests added and passing (protocol 37/37, daemon provider-profile 27/27). Next: extension (profile-preferences.ts, settings-service.ts, composer-profiles.ts credentialStatusForProfile) then webview Settings.tsx.

[claude-31.10-implementer] Checkpoint 2 done (commit 905820f): extension layer. profile-preferences.ts parses noAuth from JSON, allows empty credentialEnvVar only when noAuth true (defaults to ''). profile-secrets.ts adds CredentialSource 'none', short-circuits before SecretStorage/env lookup, description 'No authentication required'. settings-service.ts + session-view/settings-messages.ts wire contract carry noAuth field and 'none' status through snapshot/save/validate. agent-profile-picker.ts and composer-profiles.ts needed NO changes: their existing === 'missing' checks already treat 'none' as available/no-prompt. Tests added: profile-preferences (3), profile-secrets (1), settings-service (2), composer-profiles (1); all extension tests pass (unrelated pre-existing failures in sidebar-view.test.ts/webview dist tests due to webview not built yet, not from this change). Next: webview Settings.tsx UI toggle + hide key entry, then package.json config schema, then full build/test.

[claude-31.10-implementer] Checkpoint 3 done (commit c82907a): webview + config schema. Settings.tsx: Draft/EMPTY_DRAFT/profileDraft/profileFields carry noAuth; Connection fieldset has a 'No authentication required' checkbox that hides the credentialEnvVar input and hides the whole API key fieldset when checked. package.json vsagent.providerProfiles schema documents/types noAuth boolean. Tests added in custom-settings.test.tsx (3 new, 11/11 pass). Full pnpm -r build passes across all 6 packages. Full pnpm -r test: protocol 65/65, session-view 75/75, transcript 213/213, webview 918/919 (1 failing test in sidebar-view.test.tsx is a pre-existing focus/Escape flake unrelated to this change -- confirmed it passes 144/144 when run in isolation immediately after). daemon and extension full-suite runs in progress, will report final counts next.

[claude-31.10-implementer] Full verification complete. pnpm -r build: all 6 packages build clean. pnpm -r test per package: protocol 65/65, session-view 75/75, transcript 213/213, daemon 1097 passed/5 skipped (104 files), extension(vsagent) 448/448, webview 918/919 (1 failing test in sidebar-view.test.tsx 'closes search... restores focus to the previously selected session on Escape' is a pre-existing focus-state flake unrelated to this change: re-ran that file alone immediately after and got 144/144). No changes touched sidebar/search code. Branch: task-31.10-no-auth-profiles, 3 commits: fc91a5c (protocol+daemon), 905820f (extension), c82907a (webview+package.json schema). Field name chosen: ProviderProfile.noAuth (boolean, optional). Placeholder constant: NO_AUTH_CREDENTIAL_PLACEHOLDER = 'vsagent-no-auth' in packages/protocol/src/providers.ts; DEFAULT_NO_AUTH_CREDENTIAL_ENV_VAR = 'VSAGENT_NO_AUTH_TOKEN' used only for Codex env_key when credentialEnvVar is omitted. New CredentialSource/ProfileCredentialSource value 'none' distinguishes no-auth from 'missing' throughout daemon and extension. Not merged to main; not marked Done; ACs not checked per instructions. Documentation recommendation (not applied, per instructions to leave _memory untouched): _memory/knowledgeBase/designs/custom-settings-window.md StoredProfileFields table (~line 153-167) should add 'noAuth?: boolean' next to credentialEnvVar, and its validation-requirements paragraph (~line 169-171) should note noAuth as an alternative to a nonempty credential variable. No other design file appears to need updating; systemArchitecture.md was not found to reference credentialEnvVar/provider-profile internals at this level of detail.

[9653068d-f725-4252-83b7-33e3d740ccb8] Orchestrator: a Sonnet review raised one plausible defect, which I confirmed: credentialStatusForProfile (agent-profile-picker.ts) let a leftover credentialEnvVar that resolves in the environment report a noAuth profile as source 'environment'. Fixed to return early on source 'none', with a composer-profiles test that fails on the pre-fix code ('environment' vs 'none'). Merged to main as 2b82b07. On main: pnpm -r build clean; pnpm -r test protocol 65, session-view 75, transcript 213, webview 919, daemon 1102 (5 skipped), extension 451, 0 failures. Docs: custom-settings-window.md (StoredProfileFields noAuth, validation and placeholder behavior) and session-profile-selection.md (missing-credential prompt). systemArchitecture.md: no change, since credential plumbing is below its level of detail. Not yet checked by hand in VS Code.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed 2b82b07 is on main. Owner chose to close without the hand check in VS Code.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 05:36
---
executor: claude
session: 9653068d-f725-4252-83b7-33e3d740ccb8 (parent), sub-agent: TASK-31.10-implementer
starting: add no-auth profile field across protocol/daemon/extension/webview
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added a noAuth option on provider profiles (settings checkbox and vsagent.providerProfiles JSON field) that sends the fixed placeholder NO_AUTH_CREDENTIAL_PLACEHOLDER ('vsagent-no-auth'), clears ANTHROPIC_API_KEY for Claude, uses a default env_key for Codex, and hides key entry. Merged to main as 2b82b07; pnpm -r build clean and pnpm -r test 0 failures on main at merge. Manual VS Code check against a local proxy was not performed; closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->

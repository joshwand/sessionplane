---
id: TASK-44
title: >-
  Let a user specify environment variables for sessions, in config and per
  provider profile
status: Done
assignee:
  - '@codex'
created_date: '2026-08-31 00:02'
updated_date: '2026-09-06 19:22'
labels: []
dependencies: []
type: feature
ordinal: 10000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session inherits whatever environment the daemon happens to have. The only variables vsagent sets deliberately are the ones provider profiles derive: ANTHROPIC_BASE_URL, the credential var named by anthropicCredentialVar, CLAUDE_CODE_SUBAGENT_MODEL, and the Codex model_providers overrides (packages/daemon/src/provider-profile.ts). There is no way to say "sessions in this workspace run with these variables set", and no way for a profile to carry endpoint-specific variables beyond its credential.

Both are wanted:

- Config-level: a settings key holding a map of variables applied to every session started from that window or folder, so a project needing a proxy, a region, a tool path, or a harness feature flag does not need those exported into the shell that launched VS Code. Should honour the same window/folder scoping the existing vsagent settings use.
- Profile-level: an env map on a provider profile, merged when that profile is resolved, so an endpoint needing extra headers-via-env or a routing variable (an OpenRouter referer, a Z.ai region) is described once in the profile rather than in every users shell.

Open questions to settle when the task is picked up: the precedence order between ambient environment, config-level, and profile-level maps; whether a value may reference a SecretStorage key rather than sitting in plaintext settings, given that profile credentials are deliberately kept out of settings.json today; and whether an env change should apply to already-running sessions or only new ones.

Related: TASK-31 and its subtasks own the profile mechanism this extends.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A settings key applies a map of environment variables to sessions started in that window or folder, following the same scoping as the other vsagent settings
- [x] #2 A provider profile may carry its own environment map, merged when the profile is resolved
- [x] #3 Precedence between ambient, config-level and profile-level values is defined, documented, and covered by tests
- [x] #4 Variables vsagent derives itself for a profile are not silently overwritten by a user map, or the override is deliberate and documented
- [x] #5 A session started with no env configuration behaves exactly as it does today
- [x] #6 No credential material is required to sit in plaintext settings to use the feature
- [x] #7 README documents both mechanisms alongside the provider profile section
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Confirm proposed behavior: ambient < cwd-scoped session env < provider env < derived profile variables; SecretStorage references; apply on next runner start.
2. Implement protocol/daemon environment composition and validation, preserving unconfigured launch behavior and fallback launches.
3. Add cwd-scoped extension configuration and secret resolution for create/resume, profile env parsing, secure secret management, and README examples.
4. Verify targeted regressions, adversarial review, full build and test suite; merge implementation branches.

Frontend increment 1 (/root/task48): resource-scoped vsagent.env/envSecrets maps, provider env/envSecrets parsing and secure resolution helpers, schema and focused tests. Frontend increment 2: create/resume cwd-scoped wiring, set/clear environment secret commands, README and integration tests.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a07814-98e6-7b13-b78e-fce023e364f6] Backend increment: added protocol env maps and ProviderProfile.env; daemon composes ambient < session env < profile env < derived endpoint/credential/subagent variables, including credential fallback lookup. Unprofiled sessions retain the exact undefined launch-env path when no map exists; maps work without a profile when supplied. Create/resume reject malformed env maps before runner/worktree side effects (without echoing values); fallback entries retain session env only in memory and apply it on quota reattach. Verified protocol build, provider-profile tests (24 passed), daemon build.

[01a07814-98e6-7b13-b78e-fce023e364f6] Backend verification increment: added real-WebSocket RPC coverage for unprofiled resume env launch and malformed-map rejection before runner launch (with value redaction), Claude profile/session/derived precedence, and session env propagation to a quota-fallback runner. Restored server imports to type-only for type symbols. Verified daemon RPC tests: 34 passed across profile-rpc and provider-fallback-rpc; daemon build passed.

[01a07812-63a6-7af0-9697-6335a841bf8c /root] Backend commits 3e04fb2 and 75c7cac reviewed and merged; independently ran provider-profile tests (24) and real local WebSocket profile/fallback RPC tests (34), all passed. Read-only adversarial review by /root/task47 found no material defects. Frontend implementation delegated to /root/task48 in /private/tmp/vsagent-up-next-44-ui: resource-scoped env/envSecrets, profile env and secret refs resolved before RPC; secret values never stored in task logs/settings. Frontend task logging consolidated here to avoid concurrent edits of TASK-44 across branches.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; frontend /root/task48] Frontend commits 698a553 and 961c638 merged: resource-scoped env/envSecrets, per-profile maps and secret references, cwd-aware create/resume, secure set/clear commands, picker credential awareness, README. Secret bytes preserved; __proto__ variables retained safely; env-only model lookup supported. Independent review /root/task47 findings fixed. Parent independently verified 37 focused frontend tests, 24 composition tests, 34 RPC tests, pnpm build, and integrated pnpm -r test: 2109 passed, 4 existing skips. Acceptance evidence: settings scope and cwd propagation tests, profile parser and precedence/RPC tests, no-config regression, SecretStorage helper/picker tests, and README examples. No secret values persisted in session metadata.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-06 18:58
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
starting: inspect environment configuration and prepare precedence/secret/lifecycle decisions while other Up Next items implement.
---

author: @codex
created: 2026-09-06 19:04
---
executor: codex
parent session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root/task53
agent thread: 01a07814-98e6-7b13-b78e-fce023e364f6
starting: backend-only protocol and daemon environment composition, validation, credential fallback, and quota-fallback propagation.
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[01a07812-63a6-7af0-9697-6335a841bf8c] Implemented session and provider environment settings with SecretStorage references, scoped create/resume resolution, secure management commands, and documented ambient < session < profile < derived precedence. Applies at runner startup, survives quota fallback, and preserves unconfigured behavior. All seven criteria verified; main build and 2109 tests pass (4 existing skips).
<!-- SECTION:FINAL_SUMMARY:END -->

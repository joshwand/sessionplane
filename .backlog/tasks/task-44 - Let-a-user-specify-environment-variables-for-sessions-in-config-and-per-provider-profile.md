---
id: TASK-44
title: >-
  Let a user specify environment variables for sessions, in config and per
  provider profile
type: feature
status: Up Next
assignee: []
created_date: '2026-08-31 00:02'
updated_date: '2026-09-04 06:11'
labels: []
dependencies: []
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
- [ ] #1 A settings key applies a map of environment variables to sessions started in that window or folder, following the same scoping as the other vsagent settings
- [ ] #2 A provider profile may carry its own environment map, merged when the profile is resolved
- [ ] #3 Precedence between ambient, config-level and profile-level values is defined, documented, and covered by tests
- [ ] #4 Variables vsagent derives itself for a profile are not silently overwritten by a user map, or the override is deliberate and documented
- [ ] #5 A session started with no env configuration behaves exactly as it does today
- [ ] #6 No credential material is required to sit in plaintext settings to use the feature
- [ ] #7 README documents both mechanisms alongside the provider profile section
<!-- AC:END -->

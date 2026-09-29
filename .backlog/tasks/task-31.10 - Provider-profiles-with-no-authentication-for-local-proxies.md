---
id: TASK-31.10
title: Provider profiles with no authentication for local proxies
status: To Do
assignee: []
created_date: '2026-09-29 05:34'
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
- [ ] #1 A profile can be marked as requiring no authentication in the settings UI and in vsagent.providerProfiles JSON
- [ ] #2 A no-auth profile launches the Claude harness with a placeholder ANTHROPIC_AUTH_TOKEN and ANTHROPIC_API_KEY cleared, and the Codex harness with a placeholder in its env_key variable
- [ ] #3 A no-auth profile is never reported as missing a credential in the session-creation or composer pickers and the settings UI hides key entry for it
- [ ] #4 Profiles without the option behave exactly as before, including the missing-credential warning
- [ ] #5 The placeholder value is a named constant and is not treated as a secret
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

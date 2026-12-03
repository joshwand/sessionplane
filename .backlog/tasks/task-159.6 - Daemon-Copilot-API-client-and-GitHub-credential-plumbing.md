---
id: TASK-159.6
title: Daemon Copilot API client and GitHub credential plumbing
status: To Do
assignee: []
created_date: '2026-12-03T16:23:33Z'
labels:
  - copilot
  - daemon
dependencies:
  - TASK-159.3
parent_task_id: TASK-159
ordinal: 346152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The TASK-159.3 proxy needs a real upstream and a token. This subtask adds the daemon side that supplies them, per the approved design _memory/knowledgeBase/designs/copilot-claude-transport.md (sections 2 to 4): an in-memory GitHub credential holder, CAPI discovery and catalog, the 401 refresh path, and the copilot-proxy transport that launches Claude SDK sessions against the proxy.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The GitHub token reaches the daemon only through copilotInference.setCredential over the authenticated loopback WebSocket and lives in daemon memory; it is never written to disk or placed in the SDK child environment
- [ ] #2 When the gh CLI token source is selected the daemon reads the token by running gh, with no automatic fallback between token sources
- [ ] #3 The CAPI base URL is discovered from copilot_internal/user, cached for 30 minutes keyed by a hash of the token, and invalidated on token change or an upstream 401/403
- [ ] #4 An upstream 401 sends credentialNeeded and retries once if the token changed, otherwise the session gets a clear sign-in error; a 403 is not retried
- [ ] #5 GET /v1/models returns Messages-capable Claude models from the CAPI catalog in SDK form
- [ ] #6 A copilot-proxy transport in provider-profile.ts, behind the feature flag, sets ANTHROPIC_BASE_URL, a per-session ANTHROPIC_AUTH_TOKEN and the ANTHROPIC_DEFAULT_*_MODEL and ANTHROPIC_SMALL_FAST_MODEL variables from enabled catalog models, falling back to the primary model when no Haiku is enabled
- [ ] #7 Daemon status reports Copilot inference availability using the shared availability states
- [ ] #8 Unit tests cover the credential holder, discovery cache invalidation, the 401 refresh path and the transport environment
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

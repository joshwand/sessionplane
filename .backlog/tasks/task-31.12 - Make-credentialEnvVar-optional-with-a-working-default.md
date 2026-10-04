---
id: TASK-31.12
title: Make credentialEnvVar optional with a working default
status: To Do
assignee: []
created_date: '2026-10-02 17:04'
updated_date: '2026-10-02 17:16'
labels: []
dependencies: []
parent_task_id: TASK-31
ordinal: 222152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A provider profile must currently name a credential environment variable unless noAuth is set (protocol validateProfile, packages/extension/src/profile-preferences.ts ~201-212, settings-service.ts saveProfile validation). This caused a user-visible failure: unchecking 'No authentication' left the hidden credential variable blank, Save was rejected, and the typed API key was discarded.

Make credentialEnvVar optional. When blank, use a default that works. Fill the field in only to override it. The effective variable is credentialEnvVar if set. Otherwise, for Claude it is the profile's anthropicCredentialVar (default ANTHROPIC_AUTH_TOKEN), and for Codex it is OPENAI_API_KEY. That effective name drives the ambient-environment fallback in resolveCredential, the Codex env/env_key, and the credential status text. The settings UI shows the default as the field's placeholder.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Profiles with an empty or absent credentialEnvVar pass validation in protocol, extension settings parsing, and the settings service
- [x] #2 Daemon resolves the effective credential variable per harness when credentialEnvVar is blank, for both the ambient fallback and Codex env/env_key
- [x] #3 Extension credential status and profile picker use the effective default name, never an empty one
- [x] #4 Settings UI: field is optional with the default shown as placeholder; unchecking No authentication with a blank field saves and stores a typed key
- [x] #5 Unit tests cover the above; package.json settings schema and the custom-settings-window design describe the field as optional with its default
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[70a4589a part A] Protocol helper effectiveCredentialEnvVar, daemon resolveCredential/resolveProfile, extension preferences/settings-service/profile-secrets/picker, package.json schema done with tests; pnpm -r build clean. Part B (webview UI) and design doc updates remain.

[70a4589a part B] Webview: credential field labelled optional with per-harness default placeholder from protocol constants. saveProfile for unchecked noAuth with blank var sends only noAuth false, which the service accepts, then setProviderKey follows. Tests in custom-settings.test.tsx; webview suite 930 passed; pnpm -r build clean. Failed-save key discard unchanged. Design doc updates remain.

[70a4589a-f112-4f21-b1f3-1dba45ed6c52] Merged part A (68d18ef) and part B (118a527) into main. Orchestrator re-verified: pnpm -r build clean; protocol 66/66, daemon 1107 passed/5 skipped, extension 454/454, webview 930/930. Updated _memory/knowledgeBase/designs/custom-settings-window.md (optional credential variable and default rule); systemArchitecture.md does not describe credential resolution at this level, so no change. Known gap: the webview placeholder always shows ANTHROPIC_AUTH_TOKEN for Claude, even when a profile sets anthropicCredentialVar (the draft lacks that field); the daemon uses the right one. Left In Progress until a manual check in VS Code.
<!-- SECTION:NOTES:END -->

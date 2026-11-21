---
id: TASK-143.1
title: Serve the profile catalog to the composer through models.list
status: Done
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-21 23:08'
labels: []
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/model-picker.md
  - _memory/knowledgeBase/designs/model-catalog-discovery.md
parent_task_id: TASK-143
ordinal: 265152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The composer model picker for a profiled session shows only the configured catalog (shipped and saved entries) that the extension posts from postModels in packages/extension/src/chat-panel.ts; discovered provider models never appear. Route the composer through the same discovery call settings uses: the extension calls models.discover with the profile and its stored credential, so a running, finished or cold session all get the live catalog. Routing decision (user, 2026-11-21): extension-side discovery. A daemon-side models.list implementation exists unmerged on branch worktree-agent-af3e1feee87baca1c and is kept for a future web client route; do not merge it under this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Unprofiled sessions keep the harness-reported list, and a profiled catalog is never cached as or served from the unprofiled list
- [x] #2 Choosing a discovered model in the composer takes effect on the next turn for Claude and Codex harnesses, verified against a real profile, or the limitation is recorded and raised
- [x] #3 Discovery failure falls back to the shipped or cached catalog without an error surfacing as an empty picker
- [x] #4 For a profiled session the composer receives the resolved catalog (shipped, saved and discovered) obtained by the extension through models.discover with the stored credential, whether the session is running, finished or cold
- [x] #5 The configured catalog is posted immediately and replaced when discovery returns; a result arriving after the panel closed or the session profile changed is discarded
- [x] #6 A workspace-scoped profile in an untrusted workspace never sends a credential, matching the settings discovery rule
- [x] #7 Composer model rows carry contextLength and pricing when the catalog entry has them
- [x] #8 Extension tests cover running and cold profiled sessions, discovery failure, the untrusted-workspace rule and the stale-result guard
- [x] #9 Switching a session profile from the composer posts the new profile catalog (configured at once, then discovered); any in-flight result for the previous profile is discarded
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. postModels posts the configured profile catalog at once, guarded by stillOpen and a per-session generation counter, then fires models.discover with the profile and stored secret without blocking the caller. 2. Discovery is skipped unless SessionProfileAccess.credentialTrusted returns true; extension.ts allows it when the workspace is trusted or workspace and folder settings define no profiles (workspaceDefinesNoProfiles). 3. Late or superseded results are discarded; failures and empty results keep the configured catalog. 4. The set-profile handler re-runs postModels for the new profile. 5. Rows carry contextLength and pricing via composerModelRows.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f13cb7e3-1864-4bad-b66d-535e16fb322b; orchestrator] Branch worktree-agent-af3e1feee87baca1c (4a26829, c3073af) makes daemon models.list return the resolved profile catalog from the in-memory profile entry. Finding after the fact: the extension postModels in chat-panel.ts posts the configured profile catalog for profiled sessions and never calls models.list, so this branch does not change the VS Code composer. The original brief rested on a wrong premise about that path. Routing decision pending with the user: extension calls models.discover; models.list accepts optional profile and credential; or extension calls models.list as built. Agent-reported daemon suite 1297 passed on rerun after ENOSPC failures; no clean full-workspace run. Not merged.

[f13cb7e3-1864-4bad-b66d-535e16fb322b] Re-scoped to extension-side discovery after the user chose option 1. Removed models.list-specific criteria; kept the unprofiled, live setModel and fallback criteria.

[f13cb7e3-1864-4bad-b66d-535e16fb322b; agent task-143.1-ext] postModels posts configured catalog then models.discover result (profile + stored secret); trust via new optional SessionProfileAccess.credentialTrusted (extension.ts: untrusted workspace and profile id present in workspace/folder providerProfiles => no credential); generation counter plus stillOpen discard stale results; rows carry contextLength/pricing. New test chat-panel-profile-discovery.test.ts; extension typecheck clean. Left: full build/test run, live check of AC2.

[f13cb7e3-1864-4bad-b66d-535e16fb322b; orchestrator] User asked for the profile-switch reload to be fixed in this task; added as a criterion. Adversarial review (Sonnet) of 43618a4+f9dac70 confirmed: (1) profileDefinedInWorkspace compares raw keys while resolveProfiles trims them, so a padded workspace key bypasses the untrusted gate; (2) credentialTrusted absent means allowed (fails open) and the gate is looser than settings; (3) the configured-catalog post is unguarded, so a slow older call can overwrite a newer discovered list; (4) subscribe path awaits discovery before posting profiles, up to the 5s discovery timeout. Earlier orchestrator finding fixed in f9dac70: untrusted profiles were still sent to discovery without a key, which lets the daemon use ambient credentials.

[f13cb7e3-1864-4bad-b66d-535e16fb322b] Merged as 73a2e37 (merge commit). Commits 43618a4 (extension-side discovery), f9dac70 (skip discovery for untrusted profiles: the daemon otherwise uses ambient credentials), 4581039 (review fixes: fail-closed trust rule workspaceDefinesNoProfiles, absent callback skips discovery, guarded configured post, non-blocking discovery, profile switch reloads models). Full workspace build and suite on the merged branch: protocol 85, session-view 75, transcript 247, webview 1096, daemon 1308 (+5 skipped), extension 719, all passed. AC2 (discovered model takes effect next turn) is unverified: needs a live session with a real profile; code reading shows the daemon passes any ID through. Unmerged daemon-side models.list branch worktree-agent-af3e1feee87baca1c kept for TASK-16.4. Docs reconciled: designs/model-picker.md (status, Catalog delivery), basicTruths/systemArchitecture.md (Model lists).

[a93f2ca5-ecfb-4e92-af21-258279a7445f] AC2 verified by the user live on the installed 0.5.0 build: a discovered model chosen in the composer took effect on the next turn for both a Claude and a Codex profile.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-21 20:23
---
executor: claude
session: f13cb7e3-1864-4bad-b66d-535e16fb322b
starting: orchestrating; 143.1 and 143.2 delegated to Sonnet agents in separate worktrees
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Composer model picker for profiled sessions shows the configured catalog at once, then the live catalog the extension gets from models.discover with the stored key, for running, finished and cold sessions; rows carry context length and pricing; profile switch reloads the list; stale results are discarded; failures keep the configured list. Untrusted workspace profiles are never sent to discovery (fail-closed). Verified by the full workspace suite on the merged branch and by the user's live check that a discovered model takes effect on the next turn for Claude and Codex. Sessions f13cb7e3-1864-4bad-b66d-535e16fb322b, a93f2ca5-ecfb-4e92-af21-258279a7445f.
<!-- SECTION:FINAL_SUMMARY:END -->

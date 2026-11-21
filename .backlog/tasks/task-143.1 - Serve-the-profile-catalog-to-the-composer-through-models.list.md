---
id: TASK-143.1
title: Serve the profile catalog to the composer through models.list
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-21 20:09'
updated_date: '2026-11-21 20:36'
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
For a profiled session, models.list currently returns the harness-reported list (supportedModels() for Claude, model/list for Codex) and an empty list when no runner on that profile is attached. Return the profile resolved catalog (shipped, manual and discovered) instead, so the composer can offer the provider models. Resolve the two open questions in the design: where the daemon gets the profile credential for discovery outside a settings request, and whether each harness accepts an arbitrary catalog ID through setModel mid-session.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 models.list for a session attached under a profile returns that profile resolved catalog with source and safe error status
- [ ] #2 A profiled session with no attached runner still receives its catalog
- [ ] #3 Unprofiled sessions keep the harness-reported list, and a profiled catalog is never cached as or served from the unprofiled list
- [ ] #4 Choosing a discovered model in the composer takes effect on the next turn for Claude and Codex harnesses, verified against a real profile, or the limitation is recorded and raised
- [ ] #5 Discovery failure falls back to the shipped or cached catalog without an error surfacing as an empty picker
- [ ] #6 Daemon tests cover profiled, unprofiled and no-runner cases
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f13cb7e3-1864-4bad-b66d-535e16fb322b; orchestrator] Branch worktree-agent-af3e1feee87baca1c (4a26829, c3073af) makes daemon models.list return the resolved profile catalog from the in-memory profile entry. Finding after the fact: the extension postModels in chat-panel.ts posts the configured profile catalog for profiled sessions and never calls models.list, so this branch does not change the VS Code composer. The original brief rested on a wrong premise about that path. Routing decision pending with the user: extension calls models.discover; models.list accepts optional profile and credential; or extension calls models.list as built. Agent-reported daemon suite 1297 passed on rerun after ENOSPC failures; no clean full-workspace run. Not merged.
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

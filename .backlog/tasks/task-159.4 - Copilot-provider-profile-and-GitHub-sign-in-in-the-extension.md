---
id: TASK-159.4
title: Copilot provider profile and GitHub sign-in in the extension
status: To Do
assignee: []
created_date: '2026-12-01T20:35:27Z'
updated_date: '2026-12-03T16:23:45Z'
labels:
  - copilot
  - extension
dependencies:
  - TASK-159.1
  - TASK-159.6
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 298152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users need a way to choose Copilot as the inference source for a Claude session and to sign in to GitHub, using the existing provider-profile system rather than a parallel mechanism.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Copilot preset is available for Claude profiles and is labelled as using an undocumented endpoint
- [ ] #2 The extension obtains the GitHub token by the design's chosen source, passes it to the daemon in memory only, and refreshes it on session change
- [ ] #3 A signed-out or non-Copilot account produces a clear repair message rather than a failed turn
- [ ] #4 A live Claude session on a Copilot profile completes a turn with tool use
- [ ] #5 Machine-scoped settings sessionplane.copilotInference.enabled (off by default) and sessionplane.copilotInference.tokenSource (VS Code sign-in by default, gh CLI as an alternative) control the feature, and the preset appears only in trusted workspaces
- [ ] #6 A one-time risk notice states the endpoint is undocumented, use counts against Copilot credits and is at the user's own risk; acceptance is stored with a version so a changed notice asks again; the profile chip and picker keep the (unofficial) label
- [ ] #7 Per-slot default model settings for Opus, Sonnet and Haiku are offered on Copilot profiles
- [ ] #8 The live test records the 403/429 bodies for a non-Copilot account or exhausted credits where reachable, streaming with tool use and with thinking in one turn, the thinking style Claude Code picks per model, and whether /models marks integrator-gated models
- [ ] #9 User documentation for providers describes the Copilot preset, its risk and its settings
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope widened per approved design copilot-claude-transport.md section 9; now depends on TASK-159.6. A running session follows the current GitHub account; the Copilot profile is not a quota-fallback target.
<!-- SECTION:NOTES:END -->

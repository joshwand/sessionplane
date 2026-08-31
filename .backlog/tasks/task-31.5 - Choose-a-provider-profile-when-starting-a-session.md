---
id: TASK-31.5
title: Choose a provider profile when starting a session
status: To Do
assignee: []
created_date: '2026-08-31 00:01'
labels: []
dependencies:
  - TASK-31.3
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 62000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session takes its provider profile only from vsagent.claude.primaryProfile / vsagent.codex.primaryProfile, read at creation in packages/extension/src/extension.ts:607. Running one session on OpenRouter and the next on the Anthropic API means editing settings between them.

Fold the profile choice into the agent quick-pick that createSession already shows. pickAgentProvider (extension.ts:947) offers two hardcoded items today; it becomes a single pick over agent and profile, with separator rows per agent so each item stays one line, the settings-configured profile first and marked as the default so the flow stays one keystroke for anyone who does not care, and a row for running on the CLI existing auth. The choice applies to that session only and does not write back to settings.

Design and rationale: _memory/knowledgeBase/designs/session-profile-selection.md (creation section). Downstream wiring already exists - createSession sets params.profile, params.profileSecret, params.model and records the mapping through sessionProfiles.set - so the change is where those values come from.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The agent quick-pick at session creation lists each profile that serves that agent, plus a row for the CLI existing auth
- [ ] #2 The profile configured in settings sorts first for its agent and is marked as the default, so accepting the pick unchanged reproduces current behaviour
- [ ] #3 Each row shows the model the choice would run on
- [ ] #4 Selecting a profile with no stored key and no ambient env var prompts for the key and stores it in SecretStorage before the session starts; cancelling returns to the pick rather than starting a doomed session
- [ ] #5 The picked profile applies to that session only and nothing is written to settings.json
- [ ] #6 The session records the picked profile so a restart re-resolves the same one
- [ ] #7 vsagent.newSessionInProject gets the same pick
- [ ] #8 Tests cover default-row selection, an explicit non-default profile, the unprofiled row, and the missing-credential prompt
<!-- AC:END -->

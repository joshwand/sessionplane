---
id: TASK-31.11
title: Label the user settings scope as Remote in remote windows
status: To Do
assignee: []
created_date: '2026-09-29 05:34'
labels: []
dependencies: []
parent_task_id: TASK-31
type: bug
ordinal: 216152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In a remote window (WSL, SSH, container) the settings panel writes user-scope values with ConfigurationTarget.Global, which VS Code stores in the remote machine settings (~/.vscode-server/data/Machine/settings.json) rather than the local user settings.json. The panel labels the scope 'User', so users look in the wrong file. The public API only exposes the merged value, so the fix is labeling.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 When vscode.env.remoteName is set, the settings panel labels the user scope to include the remote name (for example 'User / Remote (WSL)')
- [ ] #2 The panel tells the user the value may be stored in the Remote settings file and how to open it (Preferences: Open Remote Settings (JSON))
- [ ] #3 Local windows show the existing 'User' label unchanged
- [ ] #4 Tests cover the remote and local labels
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

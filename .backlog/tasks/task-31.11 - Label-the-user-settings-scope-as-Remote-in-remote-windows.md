---
id: TASK-31.11
title: Label the user settings scope as Remote in remote windows
status: Done
assignee:
  - '@claude'
created_date: '2026-09-29 05:34'
updated_date: '2026-11-21 02:12'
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
- [x] #1 When vscode.env.remoteName is set, the settings panel labels the user scope to include the remote name (for example 'User / Remote (WSL)')
- [x] #2 The panel tells the user the value may be stored in the Remote settings file and how to open it (Preferences: Open Remote Settings (JSON))
- [x] #3 Local windows show the existing 'User' label unchanged
- [x] #4 Tests cover the remote and local labels
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9653068d-f725-4252-83b7-33e3d740ccb8] Orchestrator summary. The implementer's final notes were lost when the worktree was force-removed before they were committed; this entry replaces them. Implemented in ef8ed8f and merged to main: SettingsSnapshot.remoteName (session-view settings-messages.ts), VsCodeSettingsStorage.remoteName() returning vscode.env.remoteName (settings-panel.ts), included in SettingsService.snapshot, and Settings.tsx REMOTE_NAME_LABELS/REMOTE_SETTINGS_NOTE with the scope label 'User / Remote (<name>)' and the note shown only for User scope. Tests: settings-panel.test.ts (remoteName local and wsl) and custom-settings.test.tsx (local label, remote label and note, raw-name fallback, note hidden on workspace scope); the implementer showed the remote-label tests failing against the pre-fix Settings.tsx. On main: webview 923/923 run alone, extension 453/453, daemon 1102 (5 skipped). pnpm -r test shows 3-4 webview failures (5s timeouts in custom-settings, a focus assertion in sidebar-view) only when webview runs concurrently with daemon; suspected load from daemon tests launching the real claude CLI (TASK-110), not yet confirmed. Docs: custom-settings-window.md 'Scope and edits' updated; systemArchitecture.md needs no change. Not yet checked by hand in a WSL window.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: confirmed ef8ed8f on main; custom-settings-window.md 'Scope and edits' already describes the remote label, systemArchitecture.md needs no change. Owner chose to close without the WSL hand check.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 06:13
---
executor: claude
session: 9653068d-f725-4252-83b7-33e3d740ccb8
agent: worktree-agent-a744fa385c18f4adf
starting: implement remote-aware label for the user settings scope in settings-panel.ts, session-view SettingsScope, and webview Settings.tsx
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Settings snapshot carries vscode.env.remoteName; in remote windows the scope reads 'User / Remote (<name>)' with a note pointing to Preferences: Open Remote Settings (JSON); local windows unchanged. Merged as ef8ed8f; settings-panel and custom-settings tests pass (remote-label tests failed pre-fix). WSL hand check not performed; closed on the owner's decision.
<!-- SECTION:FINAL_SUMMARY:END -->

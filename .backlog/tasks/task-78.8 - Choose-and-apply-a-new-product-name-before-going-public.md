---
id: TASK-78.8
title: Choose and apply a new product name before going public
status: To Do
assignee: []
created_date: '2026-11-25T02:20:00Z'
updated_date: '2026-11-29T08:02:24Z'
labels: []
dependencies: []
references:
  - https://code.visualstudio.com/brand
  - >-
    https://www.microsoft.com/en-us/legal/IntellectualProperty/Trademarks/EN-US.aspx
  - https://code.visualstudio.com/api/references/extension-manifest
  - _memory/knowledgeBase/designs/web-remote-mvp.md
parent_task_id: TASK-78
ordinal: 272152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The name "vsagent" conflicts with Microsoft VS Code brand guidelines (https://code.visualstudio.com/brand): they discourage abbreviating the product name (e.g. "vscode", "VSC") and prohibit names implying Microsoft or VS Code team endorsement; "VS" also evokes the separate Visual Studio trademark. The name also ties the product to one editor, while the architecture already treats VS Code as one client of an editor-independent daemon: the planned web/mobile client and remote sessions (TASK-16, _memory/knowledgeBase/designs/web-remote-mvp.md) reuse the same protocol and UI with no VS Code. The new name therefore identifies the product as a whole and must not reference any editor; only the VS Code extension listing adds the "[Name] for Visual Studio Code" qualifier that Microsoft asks for. Renaming before the repository is public avoids migrating installed users, because the name is embedded in the extension ID, `vsagent.*` settings and commands, the `~/.vsagent` state directory, and `@vsagent/*` package names. The user chooses the name; this task applies it. Blocks the README rewrite and screenshots, which would otherwise show the old name.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The user has chosen a new product name that does not reference VS Code, Visual Studio or any other editor, and it is confirmed unused as a VS Code Marketplace extension name and displayName and as a GitHub repository name
- [ ] #2 Only the VS Code extension listing (manifest displayName and description) uses the "[Name] for Visual Studio Code" form; the daemon, protocol and shared packages, the state directory, the repository and the README use the bare product name
- [ ] #3 Settings keys, command IDs, view IDs, workspace package names, the state directory and user-visible strings use the new name, and a repository-wide search for the old name finds only intentional historical references
- [ ] #4 Existing local state and settings under the old name are migrated or the user has explicitly accepted dropping them
- [ ] #5 The workspace build and test suite pass and a packaged VSIX installs and runs under the new name
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9ada3a9e-da1a-46f0-8ecb-091f4224997d] Created from TASK-78.2 license discussion; user agreed the vsagent name should change before the public flip.

[9ada3a9e-da1a-46f0-8ecb-091f4224997d] User direction: the "for Visual Studio Code" form applies only to the extension listing; the product name must stay editor-neutral because of the planned move toward web-native clients (TASK-16).

[9301883a-fea1-4c26-942f-6424d74368d2 / step-1 agent] Step 1 done on branch worktree-agent-afbf953c696d648d3: renamed @vsagent/{daemon,protocol,session-view,transcript,webview} to @sessionplane/*, root vsagent-monorepo to sessionplane-monorepo, regenerated pnpm-lock.yaml via pnpm install. git grep '@vsagent/' outside .backlog/_memory is empty. Tests before and after identical: protocol 85, session-view 75, transcript 257, webview 1189 pass + 2 pre-existing failures (sidebar-view.test.tsx Sidebar clock), daemon 1319 pass/5 skipped, extension 748. Left: later steps (extension ID, settings/command IDs, ~/.vsagent, env vars, UI strings) and _memory updates by orchestrator.
<!-- SECTION:NOTES:END -->

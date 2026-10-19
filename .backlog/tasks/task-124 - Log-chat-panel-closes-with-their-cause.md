---
id: TASK-124
title: Log chat panel closes with their cause
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-19 19:34'
updated_date: '2026-10-19 19:38'
labels:
  - bug
  - extension
dependencies: []
type: bug
ordinal: 240152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Users see session chat tabs close without explanation. Chat panels are a custom editor (vsagent.chat); sidebar row clicks open them through openSoft with preview: true (TASK-41), so VS Code replaces the tab when the next preview opens in that group. Other causes are extension host reload and VS Code close actions. No close path is logged today (onDidDispose and disposeAll in packages/extension/src/chat-panel.ts, deactivate in extension.ts), so a close cannot be attributed after the fact.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each chat panel close writes a line to the vsagent Output channel with session id, timestamp, and whether it came from extension shutdown (disposeAll/deactivate)
- [x] #2 The close log records whether the tab was a preview (unpinned) tab at close time, using tabGroups.onDidChangeTabs or equivalent
- [x] #3 Each soft or durable open is logged with session id and preview flag
- [x] #4 Tests cover the shutdown versus ordinary close distinction where the extension test harness allows
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[64135f35-eeab-422a-9a62-478e2f3279b5] Commit 392ed07 on worktree-agent-a6cb7bd68f6393026. ChatPanels logs 'chat open', 'chat close' (reason shutdown via disposingAll flag, else closed), and 'chat tab closed' with isPreview/isPinned from tabGroups.onDidChangeTabs; listener disposed in disposeAll. Tests: test/chat-panel-close-log.test.ts; extension package 506 tests pass, tsc and build clean. Docs: systemArchitecture.md has no mention of output-channel logging or panel lifecycle at this granularity, so no update judged needed; no design change. DoD items left unchecked for orchestrator.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-19 19:35
---
executor: claude / session: 64135f35-eeab-422a-9a62-478e2f3279b5 / starting: add open/close logging to chat-panel.ts (delegated agent, worktree branch worktree-agent-a6cb7bd68f6393026)
---
<!-- COMMENTS:END -->

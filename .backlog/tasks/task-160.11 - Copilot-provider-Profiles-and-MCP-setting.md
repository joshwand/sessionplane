---
id: TASK-160.11
title: 'Copilot provider: Profiles and MCP setting'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:52Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.9
  - TASK-160.10
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 316152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 9 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `protocol/src/provider-presets.ts`, `daemon/src/provider-profile.ts`, `copilot-pool.ts`, `runners/copilot.ts`, `settings-service.ts`, `extension/package.json`. Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A token profile runs under that identity (verified via `getAuthStatus` or quota)
- [ ] #2 two sessions with different profiles run concurrently without credential bleed
- [ ] #3 a BYOK profile reaches its endpoint
- [ ] #4 `sessionplane.copilot.githubMcpServer=false` starts a session without the GitHub MCP server
- [ ] #5 idle-only switching works through `switchProfile`
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

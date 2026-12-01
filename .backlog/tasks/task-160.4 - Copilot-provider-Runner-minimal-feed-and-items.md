---
id: TASK-160.4
title: 'Copilot provider: Runner, minimal feed and items'
status: To Do
assignee: []
created_date: '2026-12-01T21:43:34Z'
labels:
  - copilot
  - provider
dependencies:
  - TASK-160.3
references:
  - _memory/knowledgeBase/designs/copilot-provider.md
parent_task_id: TASK-160
ordinal: 309152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Subtask 2 of the approved Copilot provider design (_memory/knowledgeBase/designs/copilot-provider.md, section 10). SessionPlane is adding GitHub Copilot as a third agent provider through @github/copilot-sdk, behind the sessionplane.copilot.enabled flag. Files in scope: `runners/copilot.ts`, `copilot-feed.ts`, `copilot-items.ts` (text only), `server.ts` create/send/attach. Permissions auto-reject with "permissions not yet supported". Read the design sections relevant to these files before planning; facts marked [T] or [A] there still need verifying in this task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `sessions.create {provider: 'copilot'}` starts a session in the cwd
- [ ] #2 a send streams text and thinking from `assistant.message_delta` and `assistant.reasoning_delta` (verified live) and the completed message renders
- [ ] #3 status goes running to idle on `session.idle` and stays running between model turns
- [ ] #4 events with an `agentId` do not change status
- [ ] #5 a unit test drives `CopilotRunner` against a fake client
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

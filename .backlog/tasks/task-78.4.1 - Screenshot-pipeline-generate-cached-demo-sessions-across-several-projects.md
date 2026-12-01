---
id: TASK-78.4.1
title: 'Screenshot pipeline: generate cached demo sessions across several projects'
status: To Do
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:00Z'
labels: []
dependencies: []
parent_task_id: TASK-78.4
ordinal: 303152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
README screenshots must show real sessions from more than one project with no personal content. A script builds throwaway demo projects under a scratch root, runs real claude -p sessions (haiku, ANTHROPIC_API_KEY from ~/.apikeys) with HOME pointed at a scratch home, and caches the result so UI-only screenshot refreshes spend no API money. Decisions: Playwright Electron route, cached by default with live re-record on request, haiku model.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command creates 2-3 demo projects under a /tmp scratch root and records real claude -p sessions for each into a scratch HOME's .claude directory
- [ ] #2 Re-running reuses the cache unless a refresh flag is given
- [ ] #3 No session file or path in the cache contains the real home path, username or an API key
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

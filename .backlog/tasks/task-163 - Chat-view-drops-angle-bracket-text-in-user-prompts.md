---
id: TASK-163
title: Chat view drops angle-bracket text in user prompts
status: To Do
assignee: []
created_date: '2026-12-01T21:44:42Z'
labels: []
dependencies: []
ordinal: 324152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found while capturing README screenshots (TASK-78.4.3). A todo-cli demo session whose prompt contains "done <number>" renders in the chat panel as "done ": the webview treats <number> as markup and removes it. Users writing prompts with placeholders, generics (List<T>) or HTML snippets see a different prompt from the one they sent.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A user prompt containing angle-bracket text such as done <number> or List<T> renders with that text visible in the chat panel
- [ ] #2 Assistant messages with the same text render it visibly too, unless it is inside intended markdown/HTML that the renderer supports
- [ ] #3 A regression test covers the prompt case
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

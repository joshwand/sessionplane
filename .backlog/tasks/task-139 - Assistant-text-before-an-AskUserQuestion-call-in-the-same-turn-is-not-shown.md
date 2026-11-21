---
id: TASK-139
title: Assistant text before an AskUserQuestion call in the same turn is not shown
status: To Do
assignee: []
created_date: '2026-11-21 02:22'
labels:
  - bug
  - webview
dependencies: []
priority: medium
type: bug
ordinal: 260152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In the vsagent chat panel, when the assistant writes ordinary text and then calls AskUserQuestion in the same turn, the user sees only a block that looks like a thinking trace, not the text. The explanation meant to precede the question is therefore invisible when the user is asked to decide. The same text in a turn with no tool call renders normally. Observed 2026-11-20 in a Claude session while walking through backlog tasks. Not yet investigated: it may be a transcript reduction issue (text block grouped with or classified as thinking when it precedes a tool_use), a webview rendering issue, or the blocking-card dock hiding the preceding message. Related, not duplicates: TASK-101 (rich Q/A rendering), TASK-136 (previous AskUserQuestion entries).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Reproduce: assistant text followed by AskUserQuestion in one turn, and record where the text is lost (transcript reducer, webview, or dock)
- [ ] #2 Assistant text that precedes an AskUserQuestion call in the same turn renders as normal message text and stays visible while the question card is open
- [ ] #3 Text before other tool calls (permission request, plan) is checked for the same fault
- [ ] #4 Tests cover the text-then-AskUserQuestion turn and fail against the pre-fix code
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

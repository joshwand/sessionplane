---
id: TASK-131
title: Copy button on code blocks in the chat transcript
status: To Do
assignee: []
created_date: '2026-10-26 13:27'
labels: []
dependencies: []
type: feature
ordinal: 244152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Fenced code blocks rendered in chat messages (markdown rendering in packages/webview/src/markdown.tsx) have no copy control, so copying a snippet means hand-selecting it. Add a copy button to each rendered code block that puts the block's exact source text on the clipboard.

Related: TASK-130 (transcript selection copy failing because the webview was not focused). The button should work regardless of webview focus state.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Each fenced code block in a rendered chat message shows a copy button
- [ ] #2 Clicking the button puts the block's exact source text (no line numbers, no language label, trailing newline handling consistent) on the clipboard
- [ ] #3 The button gives brief visual confirmation after a successful copy and reports failure if the clipboard write fails
- [ ] #4 The button works when the webview did not have focus before the click
- [ ] #5 The button is keyboard accessible and has an accessible label
- [ ] #6 Webview tests cover rendering the button and the copied text
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

---
id: TASK-130
title: 'bug: copying selected transcript text in a chat session copies nothing'
status: To Do
assignee:
  - '@claude'
created_date: '2026-10-26 13:24'
labels: []
dependencies: []
type: bug
ordinal: 243152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Selecting message text in a chat session and pressing Cmd-C (or context-menu Copy) copies nothing; the selection clears and focus jumps to the composer.

Diagnosed live in webview DevTools: after clicking and selecting in the transcript, the chat frame reports document.hasFocus() === false and activeElement is <body>. The transcript container (.scroll in packages/webview/src/App.tsx) is not focusable, so the click does not give the webview focus. VS Code then routes the copy command to the webview by focusing it, focus is restored to the composer textarea, the selection is cleared, and the copy runs on an empty selection.

Verified workaround in DevTools: setting tabIndex = -1 (with outline: none) on the .scroll element makes Cmd-C copy the selection.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Selecting message text in a chat session and pressing Cmd-C puts the selected text on the clipboard
- [ ] #2 Context-menu Copy on a transcript selection puts the selected text on the clipboard
- [ ] #3 Clicking or selecting in the transcript does not move focus to the composer and shows no focus outline
- [ ] #4 Composer focus behaviour (typing, completions, history recall) is unchanged
- [ ] #5 A webview test covers the transcript container being focusable
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

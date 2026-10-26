---
id: TASK-130
title: 'bug: copying selected transcript text in a chat session copies nothing'
status: Done
assignee:
  - '@claude'
created_date: '2026-10-26 13:24'
updated_date: '2026-10-26 15:25'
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
- [x] #1 Selecting message text in a chat session and pressing Cmd-C puts the selected text on the clipboard
- [x] #2 Context-menu Copy on a transcript selection puts the selected text on the clipboard
- [x] #3 Clicking or selecting in the transcript does not move focus to the composer and shows no focus outline
- [x] #4 Composer focus behaviour (typing, completions, history recall) is unchanged
- [x] #5 A webview test covers the transcript container being focusable
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[4c1a6664-d2cb-46b1-979e-e06fdcae53c0] agent worktree-agent-a9c74febd4c6b1ea1: added tabIndex={-1} to the .scroll transcript div in App.tsx, .scroll:focus {outline:none} in style.css (no other .scroll:focus rule), and a test in test/delegation-app.test.tsx (tabIndex -1 and focus() lands on it). Focus audit: composer focus is explicit el.focus() in Composer.tsx and nothing keys on blur or activeElement outside sidebar/dock tests, so composer behaviour is unaffected by code reading (AC4 left unchecked, needs manual check). Verified: webview vitest 56 files / 1037 tests pass; webview build (tsc --noEmit + vite build) ok. Cmd-C and context-menu Copy (AC1, AC2) and no-outline/no-focus-jump (AC3) need manual VS Code verification. Docs: systemArchitecture.md and designs need no update; this adds one attribute and a CSS rule with no change to component responsibilities, data flow or interfaces.

[4c1a6664-d2cb-46b1-979e-e06fdcae53c0] Merged to main as 484a4d2 (no-ff). Orchestrator re-ran on main: webview vitest 56 files / 1037 tests pass; webview build ok. Installed via install:local and verified manually in VS Code by the user: Cmd-C copies a transcript selection, context-menu Copy copies it, no focus outline or jump to the composer, composer typing/completions/history recall unchanged. No architecture or design update needed: one attribute and one CSS rule, no change to responsibilities, data flow or interfaces.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-26 13:25
---
executor: claude / parent session: 4c1a6664-d2cb-46b1-979e-e06fdcae53c0 / agent: worktree-agent-a9c74febd4c6b1ea1 / starting: make transcript .scroll focusable (tabIndex -1) so Cmd-C copies the selection
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[4c1a6664-d2cb-46b1-979e-e06fdcae53c0] The chat transcript container (.scroll in App.tsx) is now focusable (tabIndex -1, outline suppressed), so selecting text gives the webview focus and VS Code's copy command copies the selection instead of refocusing the composer. Verified by webview tests (1037 pass), webview build, and manual Cmd-C / context-menu Copy checks in VS Code. Merged as 484a4d2.
<!-- SECTION:FINAL_SUMMARY:END -->

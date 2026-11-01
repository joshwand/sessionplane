---
id: TASK-127.2
title: Render mermaid diagrams in chat Markdown
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-11-01 16:49'
updated_date: '2026-11-01 17:13'
labels: []
dependencies: []
parent_task_id: TASK-127
ordinal: 247152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Fenced mermaid blocks render as diagrams. Mermaid loads lazily as a separate chunk on first use, with securityLevel strict and a theme following VS Code light/dark. While streaming, an unclosed fence shows as a code block; the diagram draws once the closing fence arrives.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A closed mermaid fence renders as an SVG diagram in settled and streaming text
- [x] #2 An unclosed mermaid fence in streaming text shows as a code block
- [x] #3 Rendered diagrams do not re-render or flicker on later deltas
- [x] #4 Invalid mermaid source shows the source and the parse error
- [x] #5 Mermaid is code-split and not loaded until a mermaid block appears
- [x] #6 Diagram theme follows the VS Code light/dark theme
- [x] #7 Webview tests cover detection, streaming fence state, and error display
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Subagent commit 89b8779: markdown-mermaid.ts (lazy import('mermaid') chunk, securityLevel strict, theme from body class, SVG sanitized once and cached by theme plus source hash, closed-fence detection, per-key subscriptions). Mermaid 12.2.0; no eval/new Function in built output, CSP unchanged. Webview chunks: mermaid.core 655 kB, elk 1.48 MB, all lazy. Adversarial review found: post-sanitize string splice with forgeable placeholders (medium), SVG purifier lacking the image-source hook, no render timeout or per-message cap, LRU thrash of visible diagrams, themeCSS directives not locked, 4-space-indented closer misdetected. Fix agent running on the same branch.

[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Review fixes 4f7f7dd, 670057b: per-load token on placeholders plus purifier hook dropping forged data-mermaid attributes, DOM-based SVG injection, image-source hook on the SVG purifier, 10 s render timeout, 20 diagrams per view, loader retry, pinned cache entries, secure themeCSS/themeVariables/fontFamily, CommonMark closing-fence rule; image cache cap injectable (eviction test now milliseconds). Merged to main as 939302f. Verified on main: pnpm -r build clean, webview 58 files / 1067 tests, extension 40 files / 638 tests. Docs: chat-markdown-media.md mermaid section and systemArchitecture.md Chat Markdown media paragraph. Remaining: live check in a VS Code chat panel (chunk load under CSP, rendering, theme).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 17:09
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
starting: delegated implementation in worktree branch worktree-agent-a96c79b26ccd60d5d
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Closed mermaid fences render as diagrams in streaming and settled chat text via a lazily loaded mermaid chunk with strict security, VS Code theme, cached SVG, and hardened sanitizing. Open fences stay code; invalid source shows the error. Unit/jsdom verified; live VS Code check pending.
<!-- SECTION:FINAL_SUMMARY:END -->

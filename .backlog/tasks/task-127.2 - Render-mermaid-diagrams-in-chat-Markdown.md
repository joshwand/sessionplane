---
id: TASK-127.2
title: Render mermaid diagrams in chat Markdown
status: To Do
assignee: []
created_date: '2026-11-01 16:49'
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
- [ ] #1 A closed mermaid fence renders as an SVG diagram in settled and streaming text
- [ ] #2 An unclosed mermaid fence in streaming text shows as a code block
- [ ] #3 Rendered diagrams do not re-render or flicker on later deltas
- [ ] #4 Invalid mermaid source shows the source and the parse error
- [ ] #5 Mermaid is code-split and not loaded until a mermaid block appears
- [ ] #6 Diagram theme follows the VS Code light/dark theme
- [ ] #7 Webview tests cover detection, streaming fence state, and error display
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

---
id: TASK-127
title: Render images and mermaid diagrams in session Markdown
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-24 00:25'
updated_date: '2026-11-01 20:04'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Chat Markdown (packages/webview/src/markdown.tsx, marked + DOMPurify) shows image syntax and mermaid fences as raw or broken output. Render local images, allow-listed remote images, and mermaid diagrams in both streaming (live) and settled assistant text. Remote images are an exfiltration path for a prompt-injected agent, so they load only from a user-maintained host allowlist. Local images are the priority.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] All three subtasks merged to main (127.1 aff86d3, 127.2 939302f, 127.3 09ba49c), each after an adversarial review and fix pass. Final main: build clean, webview 1073 and extension 647 tests pass. Design: _memory/knowledgeBase/designs/chat-markdown-media.md. Remaining: live check in a VS Code chat panel.

[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] TASK-127.4 merged (2e3ca83): remote images now fetched by the extension host; setting changes apply to open tabs without reload. Main: build clean, webview 1077 and extension 664 tests pass.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 16:49
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
starting: split into three sequenced subtasks (local images, mermaid, remote host allowlist), all touching markdown.tsx
---
<!-- COMMENTS:END -->

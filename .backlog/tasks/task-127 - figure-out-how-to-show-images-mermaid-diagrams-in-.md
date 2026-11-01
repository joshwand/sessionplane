---
id: TASK-127
title: Render images and mermaid diagrams in session Markdown
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-24 00:25'
updated_date: '2026-11-01 16:49'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Chat Markdown (packages/webview/src/markdown.tsx, marked + DOMPurify) shows image syntax and mermaid fences as raw or broken output. Render local images, allow-listed remote images, and mermaid diagrams in both streaming (live) and settled assistant text. Remote images are an exfiltration path for a prompt-injected agent, so they load only from a user-maintained host allowlist. Local images are the priority.
<!-- SECTION:DESCRIPTION:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 16:49
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
starting: split into three sequenced subtasks (local images, mermaid, remote host allowlist), all touching markdown.tsx
---
<!-- COMMENTS:END -->

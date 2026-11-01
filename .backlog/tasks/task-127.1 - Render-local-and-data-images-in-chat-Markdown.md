---
id: TASK-127.1
title: 'Render local and data: images in chat Markdown'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-01 16:49'
updated_date: '2026-11-01 16:55'
labels: []
dependencies: []
parent_task_id: TASK-127
ordinal: 246152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Markdown image syntax with an absolute path, a path relative to the workspace root (same resolution as the openFile link handler in chat-panel.ts), or a data: URI renders inline in streaming and settled text. The extension host reads the file and returns its bytes; no widening of localResourceRoots. Priority piece of TASK-127.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An image referenced by absolute path renders inline in a settled assistant message
- [ ] #2 A workspace-relative image path renders inline
- [ ] #3 An image in streaming text renders and does not flicker or re-request on every delta
- [ ] #4 Non-image files, missing files, and files over a size cap show a readable placeholder instead of an image
- [ ] #5 data: image URIs render; other schemes are not loaded by this subtask
- [ ] #6 Webview and extension tests cover the resolve, cap, and placeholder paths
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd5796f9-1c95-48c6-97ee-d8e6882b4a66] Subagent commit 0a9a6d3: host readImage/imageResult messages, extension image-reader.ts (png/jpg/gif/webp/svg, 10 MB cap, data: URI reply, CSP unchanged), webview markdown-images.ts (marked image renderer, per-path resolved/in-flight cache, remote http(s) rendered as link not fetched). New tests pass (webview 6, extension 7); subagent reported webview 1028 and extension 509 passing and pnpm -r build clean. Adversarial review in progress; not yet merged; no live VS Code check yet.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-01 16:55
---
executor: claude
session: bd5796f9-1c95-48c6-97ee-d8e6882b4a66
starting: delegated implementation in worktree branch worktree-agent-a45261520b998d462
---
<!-- COMMENTS:END -->

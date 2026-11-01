---
id: TASK-127.1
title: 'Render local and data: images in chat Markdown'
status: To Do
assignee: []
created_date: '2026-11-01 16:49'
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

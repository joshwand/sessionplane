---
id: TASK-19.4
title: B55 Integrate Codex skills and prompt history
status: To Do
assignee: []
created_date: '2026-08-24 06:07'
labels:
  - codex
  - native
  - skills
  - history
dependencies:
  - TASK-18
parent_task_id: TASK-19
type: feature
ordinal: 38000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Use skills/list as the Codex slash-command analogue and ~/.codex/history.jsonl as the Codex prompt-history analogue without coupling shared UI to provider-specific storage.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Codex skills appear through the appropriate command-discovery UI
- [ ] #2 Codex prompt history is available through the shared history UX
- [ ] #3 Provider-specific parsing remains outside the webview
- [ ] #4 Missing or malformed history degrades gracefully
<!-- AC:END -->

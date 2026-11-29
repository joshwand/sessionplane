---
id: TASK-135
title: >-
  on window startup, restored-state tab shows uuid.vsagent-session instead of
  title
status: Up Next
assignee: []
created_date: '2026-11-11T20:56:00Z'
updated_date: '2026-11-29T06:52:44Z'
labels: []
dependencies: []
type: bug
---

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[54eb4b7a-02dc-4e7c-b8d0-dca445ac848c / worktree agent-a3b7f8a9548b7d312] Chat tab URI is now vsagent-session:/<id>/<title> (chatDocumentUri, sessionIdFromChatUri; legacy suffix parsed); selector gains vsagent-session:/**; openPanel reuses the resolved or restored tab URI. Extension tests 757 pass, build ok. Live window restore unverified.
<!-- SECTION:NOTES:END -->

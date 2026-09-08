---
id: TASK-17.3.4
title: Open a validated job log in a fresh terminal
status: To Do
assignee: []
created_date: '2026-09-08 03:21'
updated_date: '2026-09-08 04:32'
labels:
  - m3
  - detached
  - webview
dependencies:
  - TASK-17.3.3
documentation:
  - .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md
parent_task_id: TASK-17.3
type: feature
ordinal: 17260
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Own the host-mediated Open job log in terminal action from doc-1 section 12. Refetch job facts before opening a local terminal, preserve the approved distinction between inspecting a log and attaching to the running process, and keep this action in the dock.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The host resolves jobId through jobs.get and revalidates cwd, capability and safe log location; stale/unavailable/remote-only paths report why no terminal can open.
- [ ] #2 A fresh terminal provides an escaped log-inspection command/status and never reruns the job, writes its stdin or implies PTY attachment.
- [ ] #3 Host tests exercise shell metacharacters, changed job facts and unavailable paths; a recorded Extension Host check confirms the terminal wording and log behavior.
<!-- AC:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @codex
created: 2026-09-08 03:21
---
executor: codex
session: 01a07812-63a6-7af0-9697-6335a841bf8c
agent: /root
created: requested M3 reconciliation; preserves approved UX and delivery gates. To Do, no implementation started. One deliverable per isolated worktree/roughly 40-call brief; shared data ownership is explicit to avoid duplicate implementations.
---

author: @codex
created: 2026-09-08 04:32
---
[01a07812-63a6-7af0-9697-6335a841bf8c] executor: codex; agent: /root. Reordered M3 display by dependency and hierarchy: substrate, dock/shared projection, composer summary, gated periodic sampling. IDs, status, scope and dependencies unchanged.
---
<!-- COMMENTS:END -->

---
id: TASK-78.4.2
title: >-
  Screenshot pipeline: launch sandboxed VS Code with Playwright and capture the
  sidebar
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:01:03Z'
updated_date: '2026-12-01T21:14:14Z'
labels: []
dependencies:
  - TASK-78.4.1
parent_task_id: TASK-78.4
ordinal: 304152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Proves the automated capture path. Playwright's Electron driver launches the installed VS Code with HOME, user-data and extensions directories under the scratch root, so the extension cannot see the real ~/.claude or connect to the real daemon via ~/.sessionplane.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command builds and installs the VSIX into the sandboxed VS Code, opens a demo workspace, and saves a sidebar screenshot showing several demo projects
- [ ] #2 The launched VS Code never reads the real home directory's .claude or .sessionplane
- [ ] #3 The scratch VS Code process is stopped by PID at the end of the run
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
- [ ] #3 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:14:14Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: delegating Playwright Electron launcher + sidebar capture to a Sonnet worktree agent

---
<!-- COMMENTS:END -->

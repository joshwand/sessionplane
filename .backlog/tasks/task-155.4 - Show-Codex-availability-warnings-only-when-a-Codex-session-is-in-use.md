---
id: TASK-155.4
title: Show Codex availability warnings only when a Codex session is in use
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-28T06:22:00Z'
updated_date: '2026-11-28T06:35:31Z'
labels:
  - bug
  - ux
  - codex
dependencies: []
parent_task_id: TASK-155
ordinal: 289152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
extension.ts shows a VS Code warning toast via codexStatusNotifier (codex-status.ts) whenever daemon.status reports a Codex problem, including on startup. Users who only run Claude Code sessions get an irrelevant warning. Surface Codex errors only when the user creates, resumes, or has open a Codex session, or picks Codex in a provider picker.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Startup and reconnect with no Codex session open show no Codex warning
- [ ] #2 Creating, resuming, or opening a Codex session while Codex is unavailable shows the error
- [ ] #3 Tests cover both cases in codex-status or extension tests
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d41d8bf5-988f-4825-96b0-f38eddea0a6c] Implemented on branch worktree-agent-afcd8c3ce6564413d (45b91fb by Sonnet subagent, 0930d4e review fix). codexStatusGate in extension codex-status.ts: daemon.status reports are stored silently unless a Codex panel is open; the notice is surfaced when Codex is picked in the new-session flow or a panel opens a Codex session. Review fix: moved a doc comment the change had detached from stillOpen, dropped a second surface call in ensureResumed (it duplicated the open-time toast). Verified in worktree: extension tsc clean, vitest 49 files / 750 tests passed. Not verified in a running VS Code window. No architecture/design update needed: neither describes the Codex status toast. Awaiting user approval to merge.

[d41d8bf5-988f-4825-96b0-f38eddea0a6c] Per user decision, surface() shows an error when Codex is unavailable (picked or opened); observe() changes and version skew on an available Codex stay warnings. Commit 20c75a2 on worktree-agent-afcd8c3ce6564413d. extension tsc clean, vitest 49 files / 750 passed. User is trying the build in VS Code before merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-28 06:26
---
executor: claude
session: d41d8bf5-988f-4825-96b0-f38eddea0a6c
starting: delegating implementation to a Sonnet agent in a worktree
---
<!-- COMMENTS:END -->

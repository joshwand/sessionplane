---
id: TASK-17.8
title: Classify Claude subagents as background from the async launch result
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:33:40Z'
updated_date: '2026-12-01T21:33:52Z'
labels:
  - m3
  - detached
dependencies: []
parent_task_id: TASK-17
type: bug
ordinal: 307152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The background-work dock lists only task nodes with lifetime "background" and state "running" (selectBackgroundWork in packages/webview/src/work-projection.ts). The only producer of lifetime "background" is observationFor in packages/daemon/src/claude-task-discovery.ts, which sets it only when the Agent/Task tool_use input has run_in_background === true. Claude Code now runs subagents in the background by default, so orchestrators often omit the flag. Those agents are recorded with lifetime "unknown" and relationToOwnerTurn "unknown", and the dock never shows them.

Evidence: in transcript 321db12a-5262-4555-9b1f-dfcc05a218e5 (Claude Code 2.1.333) no Agent call passes run_in_background, yet 6 tool results carry toolUseResult status "async_launched" and isAsync true, and every subagent from that session is "unknown" in ~/.sessionplane/task-registry.json. Session bd367283, whose calls pass the flag explicitly, is recorded as "background".

The fix: treat the spawn's tool result as evidence too. An async launch result (isAsync true or status "async_launched") means lifetime "background" and relationToOwnerTurn "non-blocking". The explicit input flag still counts. Do not guess from the absence of evidence.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Claude subagent whose spawn has no run_in_background flag but whose tool result reports an async launch is recorded with lifetime background and relationToOwnerTurn non-blocking
- [ ] #2 Spawns with run_in_background true are still classified background
- [ ] #3 Spawns with neither the flag nor async-launch evidence stay unknown; nothing is inferred from the Claude Code version or from missing fields
- [ ] #4 Daemon tests cover flag-only, result-only, both, and neither, using transcript records shaped like real Claude Code 2.1.x output
- [ ] #5 The workspace build and test suite pass
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:33:52Z

---

executor: claude
session: a853beb6-c3a6-4c68-8504-8c67dc913cb5
starting: delegating the discovery fix to a Sonnet worktree agent

---
<!-- COMMENTS:END -->

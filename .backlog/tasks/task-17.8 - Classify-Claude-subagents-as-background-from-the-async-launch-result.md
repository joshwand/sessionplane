---
id: TASK-17.8
title: Classify Claude subagents as background from the async launch result
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-01T21:33:40Z'
updated_date: '2026-12-01T22:06:04Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[a853beb6-c3a6-4c68-8504-8c67dc913cb5 / worktree agent aae6fd88] 3ef5c67 on worktree-agent-aae6fd88c9f299273: observationFor treats structured toolUseResult isAsync/async_launched (matched by tool_use_id and owner) as background/non-blocking; 6 new tests.
[a853beb6-c3a6-4c68-8504-8c67dc913cb5] Orchestrator verification: pnpm -r build ok; pnpm -r test passes (protocol 85, session-view 75, transcript 259, webview 1195, daemon 1354 + 5 skipped, extension 770). Ran the fixed discovery against real transcripts 321db12a and a853beb6 cut just after each async launch: all 8 launches classify background/non-blocking (before the fix, all unknown). A re-scan of the full transcripts still returns unknown for every agent, including flagged ones, because discovery reads only 32KB head + 32KB tail; the registry keeps a lifetime learned earlier (task-service.ts), so live classification works, but an agent first seen after its spawn has scrolled out of the tail window stays unknown. Awaiting user approval to merge.

[a853beb6-c3a6-4c68-8504-8c67dc913cb5] Merged as dd7e605 (user approved merge; task stays open until the dock is confirmed in a reinstalled extension). Docs on main in e4ffefa: m3-detached-work.md Background subagent row and systemArchitecture.md dock paragraph now name the run_in_background input and async-launch result as evidence. Read-window limitation split out to a follow-up task.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-01T21:33:52Z

---

executor: claude
session: a853beb6-c3a6-4c68-8504-8c67dc913cb5
starting: delegating the discovery fix to a Sonnet worktree agent

---
<!-- COMMENTS:END -->

---
id: TASK-110
title: Daemon tests launch the real claude CLI through the startup model-list fetch
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-29 06:54'
updated_date: '2026-09-29 07:46'
labels: []
dependencies: []
type: bug
ordinal: 217152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
DaemonServer computes default model-list fetchers at startup (computeDefaultModelListFetchers in packages/daemon/src/server.ts ~3553): when claude is on PATH and authenticated it runs fetchClaudeModelListAtStartup, which spawns the real claude CLI (observed: 'claude --output-format stream-json ... --setting-sources=user --no-session-persistence'). About 41 daemon test files construct a server and only one injects modelListFetchers, so running the daemon suite launches the developer's real claude with their user settings: user hooks fire (for example claudio sound hooks ding repeatedly), real credentials are used, and the extra processes load the machine enough that concurrent webview tests time out in pnpm -r test. Tests must never launch real provider CLIs.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Running the daemon test suite launches no claude or codex CLI process on a machine where both are installed and authenticated
- [ ] #2 Tests that exercise the startup model-list fetch still do so against injected or mocked fetchers
- [ ] #3 Production daemon startup still fetches model lists as before; no test-only switch is read from production environment variables unless unavoidable and documented
- [ ] #4 A guard fails the suite if a test tries to spawn a real claude or codex executable
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9653068d-f725-4252-83b7-33e3d740ccb8 parent / TASK-110-implementer agent] Branch task-110-daemon-test-spawn-guard, 3 commits (27cbfb3, 84c20fb, 7b60bc8) in worktree agent-ab6efbf8a13d89c5f. Added packages/daemon/test/setup/no-real-provider-cli.ts, wired via vitest.config.ts setupFiles. Mocks model-list-fetch.js fetchClaudeModelListAtStartup/fetchCodexModelListAtStartup to no-ops (primary defense: covers all in-process DaemonServer construction with no modelListFetchers override). Adds a secondary guard wrapping both node:child_process and bare child_process spawn/execFile/execFileSync to throw TASK-110 guard errors if a test spawns the real, installed claude/codex binary; vitest.config.ts also inlines @anthropic-ai/claude-agent-sdk via test.server.deps so the guard reaches the SDK's own internal child_process import (vitest externalizes third-party deps by default, bypassing mocks otherwise -- this was found empirically after the guard initially failed to catch a real spawn). Two built-daemon integration tests spawn dist/daemon.js as a real separate process, outside the in-process guard's reach: built-job-lifecycle.test.ts (already faked codex via a fixture, added VSAGENT_CLAUDE_EXECUTABLE=/usr/bin/false) and daemon-singleton.test.ts (added both VSAGENT_CLAUDE_EXECUTABLE and VSAGENT_CODEX_EXECUTABLE=/usr/bin/false). live.test.ts/codex-live.test.ts intentionally use real CLIs but stay describe.skip unless VSAGENT_LIVE=1/VSAGENT_CODEX_LIVE=1. Verified: full daemon suite (pnpm --filter @vsagent/daemon test) 1102 passed/5 skipped, zero regressions vs baseline; pnpm -r build clean; pnpm -r test exit 0 across all packages. Process-poll proof: ran full daemon suite while polling pgrep -fl 'bin/[c]laude|bin/[c]odex' every 0.3s (bracket trick avoids the poller self-matching); zero new PIDs beyond the four pre-existing interactive claude/codex sessions already running on the machine. Guard-fires proof: temporarily commented out the model-list-fetch mock, ran bg-job-resume.test.ts, observed a real claude spawn (confirming the primary defense was necessary and the secondary guard alone was not yet sufficient before the child_process/bare-specifier+inline fix); after adding the bare 'child_process' mock and the SDK inline config, reran and no real process spawned; also wrote a throwaway test asserting spawn('/Users/dev/.local/bin/claude',...) throws /TASK-110 guard/, confirmed passing, then deleted it. Did NOT edit _memory (per brief) -- see final report for recommendation that theTechContext.md's 'pnpm test' line and env-overrides line be updated by the orchestrator to document the new setup file, the bare-specifier/inline gotcha, and the built-daemon test exception, since main's current text asserts 'no real ~/.claude' as already true when this task is what makes that true for the daemon suite. Did not check ACs or write final summary (that's finalization, left to orchestrator/next agent per task-execution guide). Did not merge to main.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 06:55
---
executor: claude / session: 9653068d-f725-4252-83b7-33e3d740ccb8 (parent), agent: TASK-110-implementer / starting: auditing daemon test spawns of real claude/codex CLIs and adding a shared mock/guard in vitest setup
---
<!-- COMMENTS:END -->

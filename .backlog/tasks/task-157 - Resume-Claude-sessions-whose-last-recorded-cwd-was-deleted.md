---
id: TASK-157
title: Resume Claude sessions whose last recorded cwd was deleted
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-29T07:00:30Z'
updated_date: '2026-11-29T07:15:05Z'
labels:
  - daemon
  - resume
dependencies: []
type: bug
ordinal: 292152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Resuming a Claude session fails with the SDK error "Claude Code native binary ... exists but failed to launch ... libc" when the session's recorded cwd no longer exists. The binary is fine; Node reports spawn into a missing cwd as ENOENT and the SDK (claude-sdk runner, dist daemon.mjs ProcessTransport error handler) maps every spawn ENOENT to the libc message.

Cause: packages/transcript/src/store.ts (~line 523) sets the session cwd from every transcript line, last one wins. When the main agent cds into a .claude/worktrees/agent-* worktree that is later removed, session.project.rootPath becomes the deleted path, and packages/daemon/src/server.ts (~line 4058) passes it as RunnerStartOptions.cwd.

Repro: session 080caeca-3d8b-4b55-a69e-637d9daf2cd9 (transcript under ~/.claude/projects/-Users-josh-Dropbox-documents--code-vsagent/); last cwd .claude/worktrees/agent-ad0b9d3df3029643c, deleted.

Also worth checking: Claude Code locates the transcript for --resume via the mangled cwd project directory, so the resume cwd should be the directory whose project dir holds the transcript (the launch cwd), not the last cwd.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Resuming a Claude session whose last recorded cwd is a deleted directory starts the runner in an existing directory from which Claude Code can find the transcript (the launch cwd / transcript project dir)
- [ ] #2 If no usable cwd exists, resume fails with a clear RPC error naming the missing directory instead of the SDK libc message
- [ ] #3 Unit tests cover the deleted-last-cwd case and the no-usable-cwd case
- [ ] #4 Sidebar/project grouping behavior for sessions that moved into worktrees is unchanged or any change is documented
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[417415cc-002b-4cec-859b-3f16a7b286f9] de12ed6 on worktree-agent-abd1f702534868d8e (agent-abd1f702534868d8e; it could not see the task because its branch predates d22955d). Adds Session.launchCwd (first cwd whose mangled path matches the transcript project dir) and daemon/src/resume-cwd.ts; sessions.resume and replaceRunner use last cwd if it exists, else launchCwd, else RpcError naming missing dirs. rootPath/grouping unchanged. Orchestrator verified in worktree: typecheck clean; pnpm -r test all pass (daemon 1325, transcript 259, webview 1191, extension 748, protocol 85, session-view 75). Not verified: real SDK resume of session 080caeca; replaceRunner failure path has no test. Review item: test/setup/fixture-cwds-exist.ts globally stubs the resolver for daemon tests. Pending: user approval to merge; _memory reconciliation after merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-29T07:15:05Z

---

executor: claude
session: 417415cc-002b-4cec-859b-3f16a7b286f9
starting: delegated fix to worktree agent agent-abd1f702534868d8e

---
<!-- COMMENTS:END -->

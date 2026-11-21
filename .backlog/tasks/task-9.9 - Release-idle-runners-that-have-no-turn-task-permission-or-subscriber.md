---
id: TASK-9.9
title: 'Release idle runners that have no turn, task, permission or subscriber'
status: In Progress
assignee:
  - '@claude'
created_date: '2026-10-24 00:27'
updated_date: '2026-11-21 09:39'
labels:
  - lifecycle
  - daemon
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-9
priority: high
type: bug
ordinal: 241152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The daemon never stops an idle runner. A runner is stopped only on Codex session removal, runner replacement (restart, profile switch, quota fallback) or daemon shutdown. The daemon survives VS Code restarts and only idle-exits after 45 minutes with no clients, so every session ever opened keeps its provider CLI and all of its MCP servers alive indefinitely. Observed 2026-10-23: two project-b Claude runners attached for 41 hours, 11 processes each, surviving a full VS Code restart.

agent-lifecycle.md section 6.9 decision 4 already sets the policy: a runner process lives until it exits, the user stops the session, or an idle timeout passes with no turn, task, or subscriber; resume starts it again. This task applies that rule to the current unsupervised runners in the daemon. TASK-9.5 later carries the same rule over to supervised runners (detach instead of stop).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An attached runner with no running turn, no running background task, no pending permission, no in-flight profile switch or interrupt-and-send, and no client subscribed to its session is stopped after a configurable grace period (named constant, env override for tests)
- [ ] #2 Any of those conditions becoming true during the grace period cancels the release
- [ ] #3 A released session shows as not attached (idle or closed), not as an error, and its pending-permission and runner state is cleared
- [ ] #4 Sending to, or reopening, a released session resumes it in a new runner with the same model, permission mode and profile
- [ ] #5 Detached job completion delivery to a released session still works or waits as it did before for a non-attached session
- [ ] #6 Unit tests cover release, each cancel condition, and resume after release; verified once against the real daemon that a closed session's CLI and MCP processes exit
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9ddac880-2594-4139-8033-db8f313c01b4 / subagent] Added packages/daemon/src/idle-release.ts (IdleRelease timer module, env VSAGENT_IDLE_RELEASE_GRACE_MS, default 30min, 0 disables) wired in server.ts (isIdleReleasable, releaseIdleRunner, stopAndForgetRunner shared with stopRunnersUnder). Unit tests pass (test/idle-release.test.ts). Left: server-level release+resume test, detached delivery check, full suite.

[9ddac880-2594-4139-8033-db8f313c01b4] Orchestrator review: merged branch (fd3ea3b, 6d54cdb, 6efdfc4) into main. Reviewed server.ts wiring; confirmed extension ChatPanel.send resumes and retries on NotAttached with the stored profile, which covers AC4 for send/reopen. On merged main after pnpm build, pnpm -r test is all green: protocol 66, session-view 75, transcript 241, webview 1077, daemon 1277 (+5 skipped), extension 664. Docs: agent-lifecycle.md 6.9 decision 4 has an implementation status paragraph, and systemArchitecture.md runner abstraction notes idle release. Known gap: a Codex runner's status does not reflect child threads, so a Codex session with running children can be released. Remaining: AC6 real-daemon check that a released session's CLI and MCP processes exit; needs the extension reinstalled and the daemon restarted.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: merged code confirmed on main (server-level release/resume tests exist in idle-release-server.test.ts). Kept In Progress by owner decision until the real-daemon check that a released session's CLI and MCP processes exit (AC6), with ACs 2-5 to be reconciled then. Codex child-thread gap split into a follow-up task.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-05 23:44
---
executor: claude
session: 9ddac880-2594-4139-8033-db8f313c01b4
starting: delegating idle-runner release (30 min default grace) to a Sonnet worktree agent
---
<!-- COMMENTS:END -->

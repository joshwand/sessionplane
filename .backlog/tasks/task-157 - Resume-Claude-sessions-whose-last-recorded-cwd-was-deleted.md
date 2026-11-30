---
id: TASK-157
title: Resume Claude sessions whose last recorded cwd was deleted
status: Done
assignee:
  - '@claude'
created_date: '2026-11-29T07:00:30Z'
updated_date: '2026-11-29T07:37:57Z'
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
- [x] #1 Resuming a Claude session whose last recorded cwd is a deleted directory starts the runner in an existing directory from which Claude Code can find the transcript (the launch cwd / transcript project dir)
- [x] #2 If no usable cwd exists, resume fails with a clear RPC error naming the missing directory instead of the SDK libc message
- [x] #3 Unit tests cover the deleted-last-cwd case and the no-usable-cwd case
- [x] #4 Sidebar/project grouping behavior for sessions that moved into worktrees is unchanged or any change is documented
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[417415cc-002b-4cec-859b-3f16a7b286f9] de12ed6 on worktree-agent-abd1f702534868d8e (agent-abd1f702534868d8e; it could not see the task because its branch predates d22955d). Adds Session.launchCwd (first cwd whose mangled path matches the transcript project dir) and daemon/src/resume-cwd.ts; sessions.resume and replaceRunner use last cwd if it exists, else launchCwd, else RpcError naming missing dirs. rootPath/grouping unchanged. Orchestrator verified in worktree: typecheck clean; pnpm -r test all pass (daemon 1325, transcript 259, webview 1191, extension 748, protocol 85, session-view 75). Not verified: real SDK resume of session 080caeca; replaceRunner failure path has no test. Review item: test/setup/fixture-cwds-exist.ts globally stubs the resolver for daemon tests. Pending: user approval to merge; _memory reconciliation after merge.

[417415cc-002b-4cec-859b-3f16a7b286f9] Runtime verification of de12ed6 (PASS). Method: built daemon from the branch (tsc -b, node out/main.js) with isolated VSAGENT_HOME, VSAGENT_CLAUDE_DIR and CLAUDE_CONFIG_DIR pointing at a temp fixture root; called sessions.resume over the real WS JSON-RPC; real /Users/josh/.local/bin/claude 2.1.332 as the runner binary. Fixture sessions (cwd sequence, first to last):
  1: <root>/repo -> <root>/repo/.claude/worktrees/agent-gone (deleted)
  2: <root>/gone-repo -> <root>/gone-repo/.claude/worktrees/agent-gone (both missing)
  3: <root>/repo -> <root>/repo/.claude/worktrees/agent-live (exists)

Branch daemon results:
  session 1: {"result":{"ok":true}}; spawned child "claude ... --resume=bbbbbbbb-...-000000000001", lsof cwd = <root>/repo; no errors in daemon.log
  session 2: {"error":{"code":-32603,"message":"cannot resume session bbbbbbbb-0000-4000-8000-000000000002: working directory no longer exists: <root>/gone-repo/.claude/worktrees/agent-gone, <root>/gone-repo"}}; no child spawned
  session 3: {"result":{"ok":true}}; child cwd = <root>/repo/.claude/worktrees/agent-live; Claude Code found the transcript (no "No conversation found"), so resuming from a live worktree works
  probe, resume session 1 again while live: {"result":{"ok":true}}, still 2 claude children (no duplicate spawn)

Baseline, installed vsagent 0.5.0 daemon (pre-fix) on the same fixtures: sessions 1 and 2 both return ok:true, then daemon.log shows "ERROR runner error on session bbbbbbbb-...-00000000000{1,2}: ReferenceError: Claude Code native binary at /Users/josh/.local/bin/claude exists but failed to launch. This usually means the binary does not match this system's libc", which is the reported failure.

Findings: (a) pre-fix, resume returned ok:true and failed asynchronously; post-fix, the missing-cwd case fails synchronously in the RPC. (b) Without CLAUDE_CONFIG_DIR set, the branch daemon's spawn succeeds but the CLI reports "No conversation found" because it reads the real ~/.claude; that is a fixture artifact. Not exercised: replaceRunner (quota-switch) failure path; real session 080caeca (needs merge, rebuild, extension reload).

[417415cc-002b-4cec-859b-3f16a7b286f9] Merged into main as 2e5460a (user-approved). Merged main: typecheck clean; pnpm -r test all pass (daemon 1330 passed/5 skipped, extension 757, webview 1195, transcript 259, protocol 85, session-view 75). Docs: _memory/basicTruths/systemArchitecture.md runner paragraph now describes launchCwd and resolveResumeCwd (82edc8a); agent-lifecycle.md and other designs do not cover resume cwd, so no change. Worktree and branch removed. Remaining before Done: user approval; real session 080caeca resume after extension rebuild/reload not yet exercised.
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

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[417415cc-002b-4cec-859b-3f16a7b286f9] Resume no longer spawns Claude Code into a deleted directory. The transcript store records launchCwd (first cwd whose mangled path names the transcript's project dir) alongside the last cwd; daemon/src/resume-cwd.ts resolves the spawn cwd for sessions.resume and the quota-switch runner replacement: last cwd if it exists, else launchCwd, else an RPC error naming the missing directories. project.rootPath and sidebar grouping are unchanged. Verified at runtime against the real claude 2.1.332 binary through the daemon's WS RPC (runner cwd = launch dir for a deleted worktree; clear error when nothing exists; live worktree still resumes in place), with the pre-fix 0.5.0 daemon reproducing the libc error on the same fixtures. Full suite passes on merged main. Docs: systemArchitecture.md updated (82edc8a); no design covers resume cwd. Risks/follow-ups: test/setup/fixture-cwds-exist.ts stubs the resolver for all daemon tests; replaceRunner failure path has no dedicated test; the real session 080caeca was not resumed on a rebuilt extension.
<!-- SECTION:FINAL_SUMMARY:END -->

# Work continuation

Use Backlog.md for live status, assignments, implementation history and verification
records. Read the relevant task before acting; these pointers do not authorize new
implementation or override another active agent's ownership.

## Copilot provider (TASK-160)

All Copilot code is on the long-lived branch `task-160-integration` (worktree
`.claude/worktrees/task-160-integration`); main has none of it. The branch merges into
main only with the user's approval, once every subtask is Done. Task status and notes
for TASK-160 subtasks live on that branch, so read them from its worktree. The design
`_memory/knowledgeBase/designs/copilot-provider.md` is current through TASK-160.15;
its section 10 table is the subtask list (row N is TASK-160.(N+2)).

- Done and merged: TASK-160.3 to TASK-160.15. Main was last merged into the branch
  just before TASK-160.15.
- Next, approved to run in parallel with a trial merge before either merges:
  TASK-160.16 (lifecycle and recoverable errors) and TASK-160.17 (commands,
  attachments, search). Both edit `packages/daemon/src/server.ts`, so give each brief
  disjoint regions and name the other agent's files. TASK-160.17 also carries
  allow-for-session over RPC (`permissions.respond` has no scope field) and the
  attachment gap (the webview treats Copilot as image-only while
  `CopilotRunner.send` drops all attachments). TASK-160.18 (acceptance and docs)
  comes last.
- Agent worktrees start from `origin/main`; each brief must first
  `git reset --hard task-160-integration` and confirm the integration tip with
  `git merge-base --is-ancestor`.
- Open follow-ups: re-check in-use state when a tab regains focus (design section 4);
  fallback-chain profiles are not credential-checked; BYOK profiles cannot be
  authored in the settings UI; the unattached feed has no file watcher; token
  identity, credential isolation and BYOK routing are verified only against fakes.
- Testing: opt-in live tests are `packages/daemon/test/copilot-live*.test.ts`, run
  after a build from `packages/daemon` with `SESSIONPLANE_COPILOT_LIVE=1` and
  `SESSIONPLANE_COPILOT_SECOND_MODEL=claude-haiku-5.5`. Unset `ANTHROPIC_API_KEY` and
  `OPENAI_API_KEY` for workspace test runs: the extension test
  `agent-profile-picker` reads them from the environment and fails when they are set.
  Daemon job and supervisor tests fail intermittently under parallel load; rerun them
  alone before believing a failure.
- `systemArchitecture.md` does not describe Copilot until the branch reaches main.
  The TASK-160.1 spike branch `worktree-agent-a9602e7179fcb80eb` is kept unmerged on
  purpose.

## Pending component boundaries

- TASK-17.3.4: terminal log handoff needs a transport decision. The bounded structured
  output API does not expose the plaintext file assumed by the original proposal.
- TASK-17.4: periodic output delivery requires explicit visible-delivery and
  queue-semantics acceptance before scheduling is enabled.
- TASK-74: observed jobs without logs can lack terminal-output evidence and fail
  retirement. Recovery of already-terminal records is part of the correctness fix.
- TASK-31: the extension does not populate the daemon's configured fallback chain.
  Secure credentials/environment resolution and real quota acceptance remain relevant.
- TASK-31.5: CLI-auth model display and creation-path profile persistence need
  acceptance coverage. TASK-31.7 owns manual live profile switching.
- TASK-18: Codex Extension Host acceptance remains distinct from automated tests.
  TASK-66 tracks async questions accepted without visible prompts.
- TASK-67: the custom settings window remains a proposed design. TASK-16 tracks
  browser and remote clients.

## Supporting review

[Detached-job simplification review](detached-job-simplification-review.md) examines
ownership and bookkeeping. Keep independent supervisor ownership, bounded output,
observe-only adoption and durable delivery acknowledgement. Consolidating retirement
bookkeeping is a design option, not authorization for a rewrite or changed policy.

Inspect `git status` and active worktrees before edits. Concurrent task and design
changes may belong to other sessions; stage only the files owned by the active task.

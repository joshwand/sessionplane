# vsagent working agreements

Durable project context lives in `_memory/` — read `_memory/basicTruths/` before exploratory work. The work queue is `_memory/basicTruths/theBacklog.md`.

## Subagent model assignment

When delegating to subagents, pick the model by role:

- Planning: Opus
- Implementation: Sonnet
- Adversarial review: Sonnet
- Mechanical edits / applying fixes: Haiku

## Delegating work

- One deliverable per brief. A brief bundling several separable deliverables yields an
  agent that runs long, and any interruption then loses everything since its last
  verified step. "One feature" is not the same as "one deliverable": on 2026-08-23 the
  sidebar time-subgroup feature went out as a single brief and produced a 14-minute
  agent that was killed and a 27-minute replacement, together 78% of the session's
  66M input tokens. It should have been three briefs, matching the three natural
  checkpoints: the shared bucketing helper in `session-view`, the row building in
  `webview/src/sidebar/model.ts`, and the expand-all control in `Sidebar.tsx`.
- Size a brief to finish in roughly 40 tool calls, and say so in the brief. Cost grows
  with the square of turn count, because every tool call re-reads the whole context. An
  agent sitting at 200k context pays 200k for each further call; the 27-minute agent
  above made 185 calls at an average 197k. If you cannot state the deliverable in a
  form that fits the budget, split it rather than hoping the agent is efficient.
- State explicitly that the agent may delegate, and name the model per role. Without
  that clause an agent runs solo by default, however large the task.
- Partition briefs by file. Two agents editing one file concurrently corrupt each
  other's work; sequence those instead of running them in parallel.
- Tell the agent to reach a compiling, verified state and report before continuing past
  a long stretch, so an interruption costs one increment rather than the whole run.
  Have it commit at each such checkpoint and keep its handoff briefing updated as it
  goes, so a kill at any moment costs one increment. Do not count on being able to tell
  a running agent to wrap up: on 2026-08-23 the stop landed first and `SendMessage`
  came back `success:false`, so the briefing had to be reconstructed from the worktree
  by hand.
- Tell an orchestrating agent how to wait for its own children. One told merely to
  "collect results" will check, find them unfinished, and return empty.
- Run the build and test suite yourself rather than relaying a subagent's claim, and
  audit a falling test count rather than accepting the explanation for it.
- Be frugal with tokens.
- Keep an eye on the 5-hour quota, wrap up work before hitting it


## Building and testing

- During an edit loop, run the narrowest command that can fail. A single test file is
  about a second and a few hundred bytes of output:

      pnpm --filter @vsagent/webview exec vitest run test/sidebar-model.test.ts

  The whole workspace is 18 seconds and 17KB, which is 1,755 tests across six packages:

      pnpm -r test

  Save the workspace run for the end. On 2026-08-23 one agent ran the full build or
  suite 21 times inside its edit loop and another did it 13 times. At 18 seconds a
  test run and longer for a build, that is on the order of ten minutes of wall clock
  spent waiting, plus roughly 90k tokens of output left sitting in context.
- Read a file once. Re-reading `model.ts` seven times, as happened that day, pays the
  full context price for each read. Note what you learned instead of re-fetching it,
  and read the range you need rather than all 1,939 lines of `Sidebar.tsx`.
- The working directory resets between Bash calls. Use absolute paths, or chain with
  `cd X && cmd` in one call. A `cd` split from the command that depends on it fails.


## Memory

- Memory edits go to the main checkout, never to a `_memory/` copy inside
  `.claude/worktrees/`. A memory update committed to an unmerged branch is invisible to
  the fresh session it exists to serve. On 2026-08-17 one was, and had to be
  cherry-picked onto main to be reachable.
- Commit memory yourself rather than delegating the commit, and check that the specific
  items you asked for actually landed before calling the update accurate.
- A handoff briefing is scaffolding, not an artifact. Write it to
  `_memory/currentState/` or to an untracked path, never to a tracked file at the repo
  root. `HANDOFF-sidebar-time-subgroups.md` was committed to a branch, carried into
  `main` by the merge, and then needed its own removal commit.


<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

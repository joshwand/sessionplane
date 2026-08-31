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
- Spawn subagents in the background, not blocking. Leave `run_in_background` at its
  default (or set it true) so the main chat stays usable while the agent works; a
  notification arrives when it finishes. Only set `run_in_background: false` when the
  very next action truly depends on the result and nothing else could happen in the
  meantime. A blocking spawn locks up the conversation and makes it impossible to
  `SendMessage` the running agent with a correction, an extra constraint, or a wrap-up
  instruction.
- Run every delegated implementation agent in its own git worktree, with
  `isolation: "worktree"` on the Agent call, and merge the branch after review. Do not
  let an agent commit straight to `main` in the shared checkout. Partitioning briefs by
  file is a correctness measure between concurrent agents; it is not a substitute for
  isolation. On 2026-08-30 two agents were run concurrently in the main checkout on the
  strength of disjoint package ownership alone, and both committed to `main`. Nothing
  was corrupted, but it is the small version of the TASK-38 bug, where two agents drove
  one working copy and neither could see the other.
- Commit or stash `.backlog/` edits before rewriting history. The `backlog` CLI writes
  to tracked files, so task status, assignees, notes, and comments live in the working
  tree until committed. On 2026-08-30 a `git reset --hard` that moved two commits off
  `main` also destroyed an approval comment on TASK-17.2 and the in-progress state and
  notes on TASK-31.5 and TASK-31.6; unstaged changes are not in the reflog, so those
  had to be rewritten by hand and one could only be reconstructed, not recovered.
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

## Logging work on a backlog task

Claiming a task by assignment is not enough. Any agent that touches a task also
leaves a trail on the task itself, so a later session can tell who was in there,
which conversation it was, and what state the work reached.

When you pick up a task:

    backlog task edit TASK-123 --status "In Progress" -a @claude \
      --comment $'session: '"$CLAUDE_CODE_SESSION_ID"$'\nstarting: <one line on what you are about to do>'

`$CLAUDE_CODE_SESSION_ID` is set in every Claude Code shell; do not guess it or
read it out of `~/.claude/projects/`. Subagents inherit the parent's id, so a
subagent logs the same session id and names itself in the text.

While working, append rather than replace, and keep the session id on each entry:

    backlog task edit TASK-123 --append-notes $'['"$CLAUDE_CODE_SESSION_ID"$'] <what changed, what was verified, what is left>'

Log at the same checkpoints where you commit: a verified increment, a change of
direction, an approach that failed and why, and anything a fresh agent would
otherwise have to rediscover. A blocked or abandoned task gets a comment saying
so before you walk away from it; an unexplained "In Progress" task with a stale
assignee is the failure mode this rule exists to prevent.

On finish, the final summary carries the session id too, so the task history
points back at the conversation that produced the work.

<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 1.50.1 -->
<CRITICAL_INSTRUCTION>

## Backlog.md Workflow

This project uses Backlog.md for task and project management.

**For every user request in this project, run `backlog instructions overview` before answering or taking action.**

Use the overview to decide whether to search, read, create, or update Backlog tasks.

Before task lifecycle actions, read the matching detailed guide:
- `backlog instructions task-creation` before creating or splitting tasks
- `backlog instructions task-execution` before planning, changing status or assignee, adding a plan or implementation notes, or implementing task work
- `backlog instructions task-finalization` before checking acceptance criteria, writing final summaries, or moving tasks to terminal statuses

Use `backlog <command> --help` before running unfamiliar commands. Help shows options, fields, and examples.

Do not edit Backlog task, draft, document, decision, or milestone markdown files directly. Use the `backlog` CLI so metadata, relationships, and history stay consistent.

</CRITICAL_INSTRUCTION>
<!-- BACKLOG.MD GUIDELINES END -->

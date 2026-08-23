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
  verified step.
- State explicitly that the agent may delegate, and name the model per role. Without
  that clause an agent runs solo by default, however large the task.
- Partition briefs by file. Two agents editing one file concurrently corrupt each
  other's work; sequence those instead of running them in parallel.
- Tell the agent to reach a compiling, verified state and report before continuing past
  a long stretch, so an interruption costs one increment rather than the whole run.
- Tell an orchestrating agent how to wait for its own children. One told merely to
  "collect results" will check, find them unfinished, and return empty.
- Run the build and test suite yourself rather than relaying a subagent's claim, and
  audit a falling test count rather than accepting the explanation for it.
- Be frugal with tokens.
- Keep an eye on the 5-hour quota, wrap up work before hitting it


## Memory

- Memory edits go to the main checkout, never to a `_memory/` copy inside
  `.claude/worktrees/`. A memory update committed to an unmerged branch is invisible to
  the fresh session it exists to serve. On 2026-08-17 one was, and had to be
  cherry-picked onto main to be reachable.
- Commit memory yourself rather than delegating the commit, and check that the specific
  items you asked for actually landed before calling the update accurate.

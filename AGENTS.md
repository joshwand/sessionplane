# SessionPlane working agreements

This file is the canonical instruction source for all executors, including Claude Code
and Codex. CLAUDE.md imports it; keep shared workflows and executor adaptations here
so both entry points prescribe the same process.

Durable project context lives in `_memory/` — read `_memory/basicTruths/` before
exploratory work. Backlog.md (`.backlog/`, accessed through the `backlog` CLI) is the
current work queue; `_memory/basicTruths/theBacklog.md` is historical context.


# Branching/worktrees

Only memory and design tasks may take place in the main checkout. All implementation tasks must take place in worktrees on short-lived feature branches, which are then merged back to main. 

All implementation tasks should be delegated to subagents (see Delegating Work below)

A parent task with many subtasks gets a long-lived feature branch, named
`feature/task-<id>-<slug>` (for example `feature/task-165-docs-site`), cut from `main`.
Subtask worktree branches start from that feature branch and merge back into it after
review. The feature branch merges into `main` only when the user approves, normally once
the parent task is complete. Memory and design edits still go to `main` in the main
checkout; mark anything that describes work existing only on the feature branch as such.


## Subagent model assignment

Use only models exposed by the active executor. Respect explicit user choices and
runtime restrictions.

| Role | Claude Code | Codex |
| --- | --- | --- |
| Planning | Opus | GPT-6-Astra |
| Implementation | Sonnet | GPT-5.6-Terra |
| Adversarial review | Sonnet | GPT-5.6-Terra |
| Mechanical edits / applying fixes | Haiku | GPT-5.6-Luna |

For Codex, use an explicit user/configured role mapping when one exists; otherwise
inherit rather than translating Claude aliases into guessed OpenAI model IDs.
Follow the active spawn tool's rules for model overrides and context inheritance.
See [Codex subagent configuration](https://learn.chatgpt.com/docs/agent-configuration/subagents).

## Executor-specific tools

Apply all shared workflows with the tools exposed by the active executor. An
unavailable tool does not waive isolation, review, verification, or task logging.

- Claude Code: use Agent with `isolation: "worktree"` for implementation and
  `run_in_background: true` for background work; use `SendMessage` to steer it.
- Codex: use the exposed spawn, message, and wait tools; do not pass Claude-only
  parameters. If spawning does not create an isolated worktree, create a dedicated
  branch/worktree first and give the agent its absolute path. Require all reads,
  edits, tests, and commits there, and verify its working directory before edits.
- If delegation or isolation is unavailable, implement the work yourself; do not
  start an implementation agent in the shared checkout.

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
- Spawn subagents in the background using the executor adaptations above, so the
  main chat stays usable for corrections. Wait only when the next action depends on
  the result and no independent work remains.
- Run every delegated implementation agent in its own git worktree and merge its
  branch after review. Do not let it commit straight to `main` in the shared
  checkout. Partitioning by file does not replace isolation: concurrent agents must
  not drive the same working copy (see TASK-38).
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
- Watch the active executor's reported quota or usage limits (including Claude's
  5-hour window); reach a verified checkpoint before exhaustion. Do not invent
  quota remaining when the executor does not expose it.


## Building and testing

- During an edit loop, run the narrowest command that can fail. A single test file is
  about a second and a few hundred bytes of output:

      pnpm --filter @sessionplane/webview exec vitest run test/sidebar-model.test.ts

  The whole workspace is 18 seconds and 17KB, which is 1,755 tests across six packages:

      pnpm -r test

  Save the workspace run for the end. On 2026-08-23 one agent ran the full build or
  suite 21 times inside its edit loop and another did it 13 times. At 18 seconds a
  test run and longer for a build, that is on the order of ten minutes of wall clock
  spent waiting, plus roughly 90k tokens of output left sitting in context.
- Read a file once. Re-reading `model.ts` seven times, as happened that day, pays the
  full context price for each read. Note what you learned instead of re-fetching it,
  and read the range you need rather than all 1,939 lines of `Sidebar.tsx`.
- Do not rely on shell working-directory state persisting between tool calls. Use
  the tool's explicit working-directory argument, absolute paths, or `cd X && cmd`
  in the same call.


## Memory

- **NoChangelogComments:** durable documentation describes current behavior,
  constraints, rationale and unresolved design choices. Update that description
  directly; do not append dated review banners, implementation recaps, commit lists
  or test-run histories. Keep execution history in Backlog task records and Git.
  Use impersonal wording; omit personal names, account details and machine-specific
  home paths from project documentation.
- Keep all canonical component designs and specifications in
  `_memory/knowledgeBase/designs/`. Backlog tasks link to those files; task notes,
  Backlog documents, and handoffs are not alternative homes for designs. Legacy
  Backlog document IDs may remain as redirects, without a duplicate design body.
- Before completing any implementation task or verified increment, review
  `_memory/basicTruths/systemArchitecture.md` and the affected designs against the
  code that actually landed. Update architecture when component responsibilities,
  ownership, lifecycle, data flow, persistence, or interfaces change; update other
  basic truths (such as repo structure) when affected. Keep the architecture concise
  and link to component designs for detail.
- Record new component designs in the canonical design directory. Reconcile existing
  designs with the implementation: status, decisions, deviations, remaining work,
  and approval gates must reflect reality. Distinguish proposed behavior from shipped
  behavior; implementation alone does not satisfy an outstanding approval gate.
- Documentation reconciliation is part of completion, including for existing tasks
  without a documentation Definition of Done item. In task notes/final summaries,
  identify the architecture/design files updated, or explicitly state why neither
  needs an update. Do not defer durable documentation to a handoff or leave it only
  in task history. Include this check in implementation briefs; the orchestrator
  reconciles and commits memory on main after reviewing the integrated work.
- Memory edits go to the main checkout, never to a `_memory/` copy inside
  any executor's worktree directory. A memory update committed to an unmerged branch is invisible to
  the fresh session it exists to serve. On 2026-08-17 one was, and had to be
  cherry-picked onto main to be reachable.
- Commit memory yourself rather than delegating the commit, and check that the specific
  items you asked for actually landed before calling the update accurate.
- A handoff briefing is scaffolding, not an artifact. Write it to
  `_memory/currentState/` or to an untracked path, never to a tracked file at the repo
  root. `HANDOFF-sidebar-time-subgroups.md` was committed to a branch, carried into
  `main` by the merge, and then needed its own removal commit.

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts.

Shell commands like `cp`, `mv`, and `rm` may be aliased to include `-i` (interactive) mode on some systems, causing the agent to hang indefinitely waiting for y/n input.

**Use these forms instead:**
```bash
# Force overwrite without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file

# For recursive operations
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

**Other commands that may prompt:**
- `scp` - use `-o BatchMode=yes` for non-interactive
- `ssh` - use `-o BatchMode=yes` to fail instead of prompting
- `apt-get` - use `-y` flag
- `brew` - use `HOMEBREW_NO_AUTO_UPDATE=1` env var

## Integrating worktree branches

Merge completed worktree branches into `main` by default. Preserve commit ancestry
so Git can recognize integrated branches and the graph reflects completed work.
Do not routinely cherry-pick or squash completed branches.

Reserve cherry-picking for cases where only specific commits belong in `main`
(for example, a branch also contains unrelated or unfinished work). Explain the
exception and record the source and integrated commit IDs in the task notes when
working on a backlog task.

After verifying integration, remove completed worktrees and local branches once
they have no uncommitted or unintegrated work and no agent is still using them.

## Logging work on a backlog task

Claiming a task by assignment is not enough. Every agent that touches a task leaves
a trail identifying its executor, conversation, and the state the work reached.

Choose provenance from the active executor, not whichever variable is present:

- Claude Code: set `agent_assignee=@claude`, `agent_executor=claude`, and
  `agent_session_id="$CLAUDE_CODE_SESSION_ID"`.
- Codex: set `agent_assignee=@codex`, `agent_executor=codex`, and
  `agent_session_id="$CODEX_THREAD_ID"` when supplied by the runtime.
- If the expected variable is absent, use an explicitly supplied session/thread ID.
  If none is available, record `unavailable` plus executor and working directory;
  never guess an ID, borrow one from another executor, or search private transcript
  stores to recover it.

Set these variables in each shell invocation that needs them. Delegated agents log
the parent's session ID and their own agent name/ID; include their own thread ID
too when exposed. Pass parent provenance in the brief.

When you pick up a task:

    backlog task edit TASK-123 --status "In Progress" -a "$agent_assignee" \
      --comment $'executor: '"$agent_executor"$'\nsession: '"$agent_session_id"$'\nstarting: <one line on what you are about to do>'

While working, append rather than replace, and keep the session id on each entry:

    backlog task edit TASK-123 --append-notes $'['"$agent_session_id"$'] <what changed, what was verified, what is left>'

Log at the same checkpoints where you commit: a verified increment, a change of
direction, an approach that failed and why, and anything a fresh agent would
otherwise have to rediscover. A blocked or abandoned task gets a comment saying
so before you walk away from it; an unexplained "In Progress" task with a stale
assignee is the failure mode this rule exists to prevent.

On finish, the final summary carries the session id too, so the task history
points back at the conversation that produced the work.

### Verification evidence

Before asking the user to approve a merge or close a task, write the verification
evidence into the task file itself (with `--append-notes`), not into a separate file.
The user reads it to compare what was built against the acceptance criteria and against
the intent behind them, so write it for a human reviewer with the least cognitive load:

- Open with the intent in one sentence and a verdict: which criteria are met, which are
  not.
- Give each acceptance criterion its own heading: the criterion, a table of the
  scenarios tried, what actually happened (real output and exit codes), and the result.
- Show the artifact where one exists: a screenshot for anything visual (image files go
  in `docs/verify-evidence/TASK-<id>/` and are linked from the note), a diff for
  generated text, real command output.
- List deviations from the design, claims checked only by reading code, and open
  decisions separately.

Link the user to the task file when reporting.

<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 1.50.1 -->
<CRITICAL_INSTRUCTION>

## Backlog.md Workflow

This project uses Backlog.md for task and project management.

**For every new conversation in this project, run `backlog instructions overview` before answering or taking action.**

Use the overview to decide whether to search, read, create, or update Backlog tasks.

Before task lifecycle actions, read the matching detailed guide:
- `backlog instructions task-creation` before creating or splitting tasks
- `backlog instructions task-execution` before planning, changing status or assignee, adding a plan or implementation notes, or implementing task work
- `backlog instructions task-finalization` before checking acceptance criteria, writing final summaries, or moving tasks to terminal statuses

Use `backlog <command> --help` before running unfamiliar commands. Help shows options, fields, and examples.

Do not edit Backlog task, draft, document, decision, or milestone markdown files directly. Use the `backlog` CLI so metadata, relationships, and history stay consistent.

</CRITICAL_INSTRUCTION>
<!-- BACKLOG.MD GUIDELINES END -->

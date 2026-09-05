# Agent Instructions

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

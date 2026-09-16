# Work continuation

Use Backlog.md for live status, assignments, implementation history and verification
records. Read the relevant task before acting; these pointers do not authorize new
implementation or override another active agent's ownership.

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

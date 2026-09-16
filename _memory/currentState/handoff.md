# Detached-job review handoff

The [simplification review](detached-job-simplification-review.md) contains the
assessment, evidence and recommendations. It is not authorization to refactor the
substrate or change retention/control policies. Read current Backlog records before
continuing; task ownership and implementation status take precedence over a handoff.

Relevant tasks are TASK-74 (no-log observed-job expiry), TASK-17.3.4 (terminal log
handoff) and TASK-17.4 (periodic delivery). The
[detached-work design](../knowledgeBase/designs/m3-detached-work.md) defines component
ownership, output/acknowledgement semantics, resource limits and approval gates.

Preserve independent supervisor ownership, bounded output, verified process identity,
observe-only adoption and durable delivery acknowledgement. Consolidating daemon
retirement records is an optional design proposal; moving code between files alone
does not remove a durable ownership boundary.

Use [AGENTS.md](../../AGENTS.md) for isolation, delegation and task provenance.
Inspect active worktrees and working-tree changes before editing. Scope any authorized
follow-up as a bounded deliverable with evidence for the behavior it changes.

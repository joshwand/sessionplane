# Product Context

vsagent gives Alex a first-class VS Code surface for coding-agent sessions — initially Claude Code running locally, later other agents (codex, pi) and remote substrates (ssh, docker/microvm, cloud runners), with eventual web/mobile clients.

Core needs it serves:

- Machine-wide session browsing from `~/.claude`, organized by project, with live status (running / needs-input / idle / done / error).
- Resume any session and chat with it in a rich streaming UI: thinking, tools, diffs, subagents, collapsible blocks, file hyperlinks.
- Sessions keep running when VS Code quits (the daemon owns the agent processes, not the editor).
- Create new sessions (cwd, model, permission mode), approve/deny permission requests inline, switch permission modes mid-session.
- Status, context occupancy, and eventually honest token-usage visibility (no fake quota-remaining numbers; there is no official quota API).
- Worktree workflows, forking, model switching (milestone 2+).

Quality bar: superb UX, resilient, fast, maintainable, cloud-portable. Sessions started here are fully interchangeable with the `claude` CLI in a terminal — same transcript store, same auth (Pro/Max OAuth read automatically by the SDK).

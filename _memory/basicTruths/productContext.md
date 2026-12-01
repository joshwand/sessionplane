# Product Context

SessionPlane provides a first-class VS Code surface for coding-agent sessions — Claude Code and Codex running locally, with other agents and remote substrates (ssh, docker/microvm, cloud runners) and web/mobile clients remaining future scope.

Core needs it serves:

- Machine-wide session browsing from Claude disk history and the Codex app-server, organized by project, with live status (running / needs-input / idle / done / error).
- Resume any session and chat with it in a rich streaming UI: thinking, tools, diffs, subagents, collapsible blocks, file hyperlinks.
- Sessions keep running when VS Code quits (the daemon owns the agent processes, not the editor).
- Create new sessions (cwd, model, permission mode), approve/deny permission requests inline, switch permission modes mid-session.
- Status, context occupancy, and eventually honest token-usage visibility (no fake quota-remaining numbers; there is no official quota API).
- Worktree workflows, Claude forking, model switching, provider selection and launch environment configuration.
- Opt-in detached jobs and shared background-work inspection, with manual delivery to attached idle sessions; periodic delivery remains gated.

Quality bar: superb UX, resilient, fast, maintainable, cloud-portable. Claude sessions use the same transcript store and default CLI authentication; explicit provider profiles can select other endpoints. Provider-specific capabilities remain visible rather than implying every Claude action exists for Codex.

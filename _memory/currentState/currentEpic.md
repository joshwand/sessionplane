# Current Epic

Milestone 2: post-chat-loop features. Items 1–3 (diff viewer, new-session UI, permission mode switching) are done and human-verified as of 2026-08-10. Next up in order: worktree support, then fork-from-message, setModel + context meter, config panel, pagination.

Active considerations:

- Anything that changes the daemon RPC surface incompatibly goes to Alex first; additive RPC methods are fine.
- Packaging/publishing the extension is a Alex decision, not started.
- During development the running daemon serves stale code until killed (`~/.vsagent/daemon.json` has the pid); remember to restart it when testing daemon changes from the extension.

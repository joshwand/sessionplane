# Current Epic

Milestone 2: post-chat-loop features. Items 1–3 (diff viewer, new-session UI, permission mode switching) are done and human-verified as of 2026-08-10. Item 4 (worktree support) and bugs B1/B2 are code-complete on branch `worktree-kb-sdk-session-visibility` (commits f27f42a, 2a0d122) as of 2026-08-11, adversarially reviewed and green on tests, but NOT yet human-verified in the Extension Development Host or merged to main. Next up in order: human-verify and merge that branch, then fork-from-message (item 5, scoping in progress), setModel + context meter, config panel, pagination.

Active considerations:

- Anything that changes the daemon RPC surface incompatibly goes to Alex first; additive RPC methods are fine.
- Packaging/publishing the extension is a Alex decision, not started.
- During development the running daemon serves stale code until killed (`~/.vsagent/daemon.json` has the pid); remember to restart it when testing daemon changes from the extension.

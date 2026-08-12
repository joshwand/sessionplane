# Current Epic

Milestone 2: post-chat-loop features. Items 1–3 (diff viewer, new-session UI, permission mode switching) are done and human-verified as of 2026-08-10. Items 4–6 (worktree support, fork-from-message, setModel + context meter) and bugs B1/B2 are all code-complete on branch `worktree-kb-sdk-session-visibility` (commits f27f42a, 2a0d122, 223bb06, 4012ab7) as of 2026-08-11, plus an observer bug fix (2478822) from a live dogfooding report. All adversarially reviewed and green on tests (full workspace: transcript 29, webview 33, daemon 55 passed / 2 live-skipped), but **NOT yet human-verified in the Extension Development Host or merged to main**. Next up in order: human-verify and merge that branch, then items 7 (config panel) and 8 (pagination), both being scoped now.

Active considerations:

- Anything that changes the daemon RPC surface incompatibly goes to Alex first; additive RPC methods are fine.
- Packaging/publishing the extension is a Alex decision, not started.
- During development the running daemon serves stale code until killed (`~/.vsagent/daemon.json` has the pid); remember to restart it when testing daemon changes from the extension.

# Project Scope

The authoritative plan is `../knowledgeBase/designs/vsagent-plan.md` (copied from Alex's approved plan file). It wins over any other memory file where they disagree.

**Decisions made with Alex:**

1. A standalone local daemon owns agent processes; the VS Code extension is a thin client over a WS JSON-RPC API. Web/mobile clients later reuse the same API.
2. Primary driver is the Claude Agent SDK (TypeScript) / stream-json — not PTY scraping.
3. Milestones: M1 = full chat loop (done). M2 = diff viewer (done), new-session UI (done), worktrees, forking, setModel, context meter, config panel. M3 = CLI runner parity, codex spike, remote daemons, launchd, usage aggregation, web client.

**In scope now (M2 remainder):** worktree create/list/prune/merge, fork-from-message, mid-session setModel, context meter, per-session config panel, pagination, recent-activity quick-pick.

**Out of scope until Alex scopes them:** remote/substrate work, packaging/publishing the extension. (Codex was on this list until the MVP shipped 2026-08-15/16 without a recorded scoping decision; Alex scoped it to core-loop parity on 2026-08-22, see `../knowledgeBase/designs/codex-parity.md`.) Bring to Alex: anything that changes the daemon RPC surface incompatibly.

**Hard constraints:**

- Never write to `~/.claude.json` or anything CC-owned under `~/.claude`. The store is read-only for us; our own state lives in `~/.vsagent`.
- The transcript parser must never throw on unknown input; unknown line types render as collapsed raw JSON.
- No code path may ever read a whole transcript into one buffer (real files reach 251MB); tail-loading with byte offsets is mandatory.
- Package boundaries: daemon and protocol never import `vscode`; webview never imports Node builtins. This separation is what makes the later web/mobile port possible.

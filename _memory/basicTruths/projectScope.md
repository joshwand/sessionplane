# Project Scope

[The product plan](../knowledgeBase/designs/sessionplane-plan.md)
defines architectural constraints; component designs define feature scope. Backlog is the execution/status source of truth.

**Established architecture:** a local daemon owns provider runners; the VS Code
extension hosts chat and sidebar webviews over authenticated JSON-RPC. Claude uses
the Agent SDK and read-only history; Codex uses its app-server protocol. Web/mobile
clients remain future consumers of the same boundary.

**Delivered scope:** M1/M2 core chat, edits, worktrees and Claude fork/model/config
workflows; React sidebar and shared session-view logic; Codex core-loop parity;
provider selection and environment configuration; a custom Session defaults/Providers/Environment
settings editor; packaged local releases. Codex's remaining human Extension Host acceptance is still tracked in
TASK-18. Profile selection/fallback also retain explicit gaps under TASK-31.

**M3 partial delivery:** the approved manual-first detached-job substrate is complete
under TASK-17.2 and remains opt-in. Shared background projection, dock inspection,
manual controls and composer summary are implemented. TASK-17.3 remains open for
terminal log handoff and applicable live acceptance; TASK-17.4 periodic sampling
requires its separate explicit delivery/UX approval. TASK-74 tracks no-log adopted
job expiry. Creation-time completion delivery is implemented and accepted under
TASK-17.5, including visible Extension Host delivery and a live provider response. See
[detached work](../knowledgeBase/designs/m3-detached-work.md).

**Planned or unfinished:** [web/remote clients](../knowledgeBase/designs/web-remote-mvp.md)
(TASK-16), manual live provider switching (TASK-31.7), remaining fallback integration
and acceptance. The [custom settings window](../knowledgeBase/designs/custom-settings-window.md)
covers scoped session defaults, provider setup, advanced fields and environment
configuration, with daemon-backed model catalogs. Do not equate an approved design or implemented backend with shipped UI or completed acceptance. Incompatible daemon RPC changes require explicit design approval.

**Hard constraints:**

- Never write to `~/.claude.json` or anything CC-owned under `~/.claude`. The store is read-only for us; our own state lives in `~/.sessionplane`.
- The transcript parser must never throw on unknown input; unknown line types render as collapsed raw JSON.
- No code path may ever read a whole transcript into one buffer (real files reach 251MB); tail-loading with byte offsets is mandatory.
- Package boundaries: daemon and protocol never import `vscode`; webview never imports Node builtins. This separation is what makes the later web/mobile port possible.

# Web client and remote sessions: MVP design

Status review 2026-09-16: planned, not implemented; TASK-16 and its web/remote
increments remain To Do. The browser harness is a rendering/test surface, not a
shipped browser client or remote connection feature. The sidebar/shared session-view
prerequisite has landed. Codex and detached work have since been scoped and largely
implemented under their own designs; the original unscoped statement below applied
only to the August 17 design date.

Scoped with Alex 2026-08-17. This is the scoping for the web-client and remote-daemon
portions of M3 (previously "not scoped with Alex yet"). At that design date, Codex runner, CLI runner
parity, usage aggregation, and the detached lane were still unscoped; the status
review above records the later Codex and detached-work decisions.

Grounding facts, all verified against the code on this date:

- `packages/webview` imports no Node builtins and no `vscode` (grep-verified). The
  real `App` with the real stylesheet already runs in a plain browser via
  `packages/webview/harness.html` + `harness/main.tsx`, driven by `window.postMessage`
  with the same envelopes the extension sends.
- `packages/webview/src/style.css` is fully tokenized on 46 `--vscode-*` variables;
  `harness/theme.css` (80 lines) supplies a complete Dark Modern set of them.
- Of the 17 `ViewMessage` kinds handled by `packages/extension/src/chat-panel.ts`
  (~800 lines), 13 are straight pass-throughs to daemon RPC. Only 4 are genuinely
  VS Code-specific: `openFile`, `openDiff`, `queryFiles`, `captureSelection`.
- The daemon binds `127.0.0.1` on an ephemeral port (`packages/daemon/src/server.ts`,
  `listen`), serves exactly one HTTP endpoint (`GET /healthz`, everything else 404),
  and authenticates WS upgrades with a per-process random bearer token written to
  `~/.vsagent/daemon.json` (0600). The auth check already accepts the token as a
  query param because browsers cannot set WS headers (server.ts ~618). No TLS
  anywhere; no host/port override in `packages/daemon/src/env.ts`.
- `packages/extension/src/daemon-client.ts` discovers exactly one daemon from
  `~/.vsagent/daemon.json`. No roster or multi-daemon concept exists.
- `packages/daemon/src/idle.ts` exits the daemon when no clients are attached and no
  work is running — correct locally, wrong for a headless remote box.

## Part 1: web/mobile client MVP

Goal: browse and chat with sessions from any browser, including a phone, against a
daemon reachable over the network. No native mobile app; "mobile" means this web
client with responsive CSS at narrow widths.

Scope, in build order:

1. **Browser WS transport.** In `packages/webview/src/bridge.ts`, the VS Code API is
   acquired through one function that already has a non-VS Code fallback. Swap in a
   transport speaking JSON-RPC over `WS /rpc` directly to the daemon, token via query
   param (already supported server-side).
2. **Browser-side message pump.** Reimplement `chat-panel.ts`'s pump in the browser.
   Most of its ~800 lines is RPC-to-postMessage plumbing that collapses when the
   client talks to the daemon directly; the 13 pass-through message kinds become
   direct RPC calls.
3. **The 4 VS Code-only messages.** `captureSelection`: dropped (no browser
   analogue). `queryFiles` (@-mention file search): deferred, or a small daemon-side
   search (the daemon's `commands.ts` already does project-dir discovery). `openFile`
   and `openDiff`: one new daemon RPC `files.read` so diffs render in-page — the
   "before" side already comes from `fileHistory.read`; only the "after" side
   currently reads local disk through VS Code.
4. **Static serving.** Daemon serves the web bundle (currently 404s everything but
   `/healthz`) so one process provides the whole thing. Token handed over via URL
   fragment or a login field.
5. **Session list.** Depends on the `worktree-sidebar-webview` branch landing: once
   the sidebar is a webview, the session browser is also VS Code-free and the web
   client gets browse + chat. Strict fallback if that branch stalls: URL-per-session
   chat page first, list later.
6. **Responsive CSS pass** for narrow widths. The virtualized list, markdown
   rendering, and permission cards work in mobile Safari/Chrome as-is.

Packaging: new `packages/web` (or a second Vite entry in `packages/webview`)
following the `harness.html` pattern, with `harness/theme.css` promoted to a real
stylesheet.

## Part 2: remote sessions MVP

Two tiers.

**Tier 0 — ssh port-forward.** Zero daemon code; already works in principle:
`ssh -L <port>:127.0.0.1:<port> box` plus the token from the remote
`~/.vsagent/daemon.json`. The only MVP code is a "connect to host:port + token"
entry point in the client, replacing the single-file local discovery in
`daemon-client.ts`.

**Tier 1 — direct/tunneled access** (laptop-from-cloud, phone access):

1. Configurable bind host/port via `env.ts` and `listen()`.
2. Transport security via Tailscale rather than daemon-side TLS. Single-user, so the
   tailnet (or `tailscale serve`, which terminates HTTPS) avoids cert management in
   the daemon. Raw `wss` support deliberately out of the MVP.
3. Durable token replacing the per-process random one, so a daemon restart does not
   require re-fetching `daemon.json` from the remote box.
4. Client-side roster: `~/.vsagent/daemons.json` listing named endpoints (local,
   cloud-box), read by both extension and web client. First multi-daemon concept in
   the codebase.
5. Headless-daemon fixes: disable or lengthen `IdleGovernor` when remote (a remote
   daemon with no clients attached is the normal state, not a reason to exit); plus
   a launchd/systemd unit.

## Sequencing

Remote tier 0 is available today. The web client is the biggest single chunk (pump +
`files.read` + static serving; roughly a focused week of sessions) and is what makes
remote pay off — the target combination is cloud box + phone browser. Tier 1 items
are each small and trail in behind. Landing `worktree-sidebar-webview` first makes
the web client meaningfully better for little extra cost.

## Constraints carried over

- Package boundaries stay as-is: daemon and protocol never import `vscode`; the web
  client never imports Node builtins.
- Bring to Alex: anything that changes the daemon RPC surface incompatibly.
  `files.read` and daemon-side file search are additive.
- Security posture until tier 1 item 3 lands: the shared bearer token is the entire
  auth model — no origin check, no per-client identity, no rotation. Acceptable over
  loopback/ssh/tailnet only; never expose the port publicly.

# Web client and remote sessions

Planned scope under TASK-16; browser and remote connection clients are not
implemented. The browser harness is a rendering/test surface. The React sidebar
and shared session-view package provide reusable browsing components.

The daemon uses authenticated loopback WebSocket JSON-RPC and local discovery.
A remote client must supply endpoint/credential configuration and cannot assume
local files, VS Code APIs or a continuously attached editor. Host-only actions
require explicit browser equivalents or visible capability absence.

## Part 1: web/mobile client MVP

Goal: browse and chat with sessions from any browser, including a phone, against a
daemon reachable over the network. No native mobile app; "mobile" means this web
client with responsive CSS at narrow widths.

Scope, in build order:

1. **Browser WS transport.** In `packages/webview/src/bridge.ts`, the VS Code API is
   acquired through one function that already has a non-VS Code fallback. Swap in a
   transport speaking JSON-RPC over `WS /rpc` directly to the daemon, token via query
   param (already supported server-side).
2. **Browser-side message pump.** Translate UI intents into daemon RPC and route
   snapshots/events into the same presentation contracts as the extension host.
3. **The 4 VS Code-only messages.** `captureSelection`: dropped (no browser
   analogue). `queryFiles` (@-mention file search): deferred, or a small daemon-side
   search (the daemon's `commands.ts` already does project-dir discovery). `openFile`
   and `openDiff`: one new daemon RPC `files.read` so diffs render in-page — the
   "before" side already comes from `fileHistory.read`; only the "after" side
   currently reads local disk through VS Code.
4. **Static serving.** Daemon serves the web bundle (currently 404s everything but
   `/healthz`) so one process provides the whole thing. Token handed over via URL
   fragment or a login field.
5. **Session list.** Reuse the React sidebar and shared session-view logic with a
   browser transport and host-independent actions.
6. **Responsive CSS pass** for narrow widths. The virtualized list, markdown
   rendering, and permission cards work in mobile Safari/Chrome as-is.

Packaging: new `packages/web` (or a second Vite entry in `packages/webview`)
following the `harness.html` pattern, with `harness/theme.css` promoted to a real
stylesheet.

## Part 2: remote sessions MVP

Two tiers. Both assume one reachable box running the whole daemon. The
proposed cloud model in `agent-lifecycle.md` 6.10 instead keeps the daemon as
an always-reachable control plane and moves agent processes into per-session
sandboxes that suspend between turns.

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

Remote tier 0 requires a client endpoint/token entry point. Browser delivery needs
its transport, message pump, file-read capability and static serving; remote tier 1
adds durable discovery/authentication and headless lifecycle behavior. The target
is a reachable daemon plus a browser client, including narrow mobile layouts.

## Constraints carried over

- Package boundaries stay as-is: daemon and protocol never import `vscode`; the web
  client never imports Node builtins.
- Incompatible daemon RPC changes require explicit design approval.
  `files.read` and daemon-side file search are additive.
- Security posture until tier 1 item 3 lands: the shared bearer token is the entire
  auth model — no origin check, no per-client identity, no rotation. Acceptable over
  loopback/ssh/tailnet only; never expose the port publicly.

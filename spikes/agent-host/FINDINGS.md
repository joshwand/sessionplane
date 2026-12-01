# TASK-9.10 findings: VS Code Agent Host as the in-sandbox runtime host

Tested with VS Code 1.144.0 on macOS. Linux was not run. No live model turn was
exercised. Probe scripts: `probe.mjs` (AHP connect and reconnect), `hold.mjs`
(holds a connection open across SIGSTOP and SIGCONT).

## Recommendation

Do not adopt. Build the runtime host from the TASK-9.4 supervisor core, and borrow
AHP's reconnect vocabulary (monotonic server sequence, replay or snapshot on
reconnect). Reasons:

- The server build's license forbids hosting it or offering it inside another
  product.
- The adapters lack per-session credential overlays, `stopTask` and detached jobs.
- Codex runs as a stdio child of the host, so it cannot attach to a long-lived
  external app-server.
- A host restart loses all sessions; nothing reattaches to a running agent process.

## 1. Headless operation

Runs headless on macOS without a VS Code window:

    code agent host --foreground --new-instance --host 127.0.0.1 --port 18765 \
      --connection-token-file <file> --server-data-dir <dir> \
      --user-data-dir <dir> --cli-data-dir <dir>

- First start downloads a 574 MB VS Code server for the pinned commit, then logs
  "Agent Host v1.144.0 ready" at `ws://localhost:18765?tkn=...`.
- Connecting needs no login. A wrong token is rejected.
- A log was still written under `~/.vscode-server/cli/` despite `--cli-data-dir`.
- Linux: not run. Support is inferred from the standalone CLI's remote-server
  design.

## 2. License and authentication

- The downloaded server is under the Microsoft pre-release license terms for VS Code
  Remote Development. They require a licensed VS Code and forbid hosting the server
  or offering it inside another product. The microsoft/vscode source is MIT. This is
  a reading of the license text, not legal advice.
- Copilot provider: requires a GitHub sign-in.
- Claude: native mode inherits the host environment (`ANTHROPIC_API_KEY` or an
  OAuth token). When the host is signed in to GitHub, Claude traffic is routed
  through a Copilot proxy.
- Codex: always launched against a local VS Code proxy. Codex did not appear in this
  host's agent list; how it is enabled was not determined.

## 3. Adapter coverage

Source: `src/vs/platform/agentHost/node/claude` and
`src/vs/platform/agentHost/node/codex` in microsoft/vscode.

| SessionPlane need | Claude adapter | Codex adapter |
| --- | --- | --- |
| Permission requests | `canUseTool` | `requestApproval` handlers |
| Input mid-turn | Prompt queue | `turn/steer` |
| Resume | SDK cold resume from transcript | `thread/resume` |
| Background task stop (`stopTask`) | Not found (keyword search only) | Not applicable |
| Detached jobs | Not found | Not found |
| Per-session base URL, API key, `CODEX_HOME` overlay | No; host-wide environment only | No; host-wide env and `-c` args, plus per-thread `thread/start.config` |
| Attach to an external long-lived app-server | n/a | No; app-server is a stdio child of the host |
| Reattach to a running agent after host death | No | No |

## 4. Reconnect and suspend

Tested against an idle host only; no session or turn was created.

- `reconnect` must be the first message on a connection. After `initialize` it
  returns "Method not found".
- With a stale sequence number, `reconnect` returned a snapshot. The replay form was
  not observed.
- SIGSTOP of the agentHost process for 6 s, then SIGCONT: the socket stayed open,
  replies froze, and all queued pings were answered afterwards.
- SIGKILL of the agentHost process: the client saw close code 1006. The Rust
  supervisor respawned the host with `serverSeq` reset to 5 and no sessions.
- The AHP spec says in-flight turns SHOULD be considered failed when the host dies.

## Not verified

- Linux, sandbox images, and any live model turn.
- Session creation over AHP and the replay form of `reconnect`.
- An in-flight turn across SIGSTOP or kill.
- How Codex is enabled in the host.
- Absence of `stopTask` beyond a keyword search.

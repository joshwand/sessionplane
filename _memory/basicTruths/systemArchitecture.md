# System Architecture

Maintenance: review this overview as implementation tasks land, per the Memory
section of `AGENTS.md`. Keep shipped architecture here and detailed component
designs in [`../knowledgeBase/designs/`](../knowledgeBase/designs/); distinguish
approved plans from implemented behavior.

```
VS Code extension (thin client) ──WS JSON-RPC + bearer token──> daemon (owns SDK sessions)
        │                                                          │
   webview (React chat UI)                                    ~/.claude (read-only)
        │  typed postMessage bridge                           ~/.vsagent (our state)
```

**Daemon lifecycle:** extension checks `~/.vsagent/daemon.json` ({port, token, pid, procStart, version}), probes `/healthz`, spawns detached (`unref()`, env scrubbed of NODE_OPTIONS/VSCODE_INSPECTOR_OPTIONS) if stale. The daemon survives VS Code quitting because SDK `query()` loops live in it. A daemon predating a code change keeps running with old code — kill it so the next connect respawns the new bundle.

**Claude rendering, dual sources and one reducer:** completed items always come from the transcript on disk through SessionFeed (identical for attached and external sessions); the runner only contributes streaming deltas, status, and permission requests. Both paths go through `transcript/src/reduce.ts`, so cold and live rendering are identical.

**Codex rendering and connection ownership:** Codex history and live items come from the app-server protocol, through CodexFeed and codex-items, rather than the Claude JSONL reducer. The daemon owns a connection pool shared by the catalog, feeds, and runners. Sessions with the same environment/configuration share a long-lived child; provider credential overlays get isolated children. Closing a session releases its lease; daemon shutdown terminates the pool. Read feeds receive profile connection notifications as well, filtered by thread ID. Generated protocol types are vendored from the installed CLI with `node scripts/vendor-codex-bindings.mjs`. A version mismatch warns and continues. `daemon.status.codex` distinguishes unavailable, signed-out, error, and available (including empty catalog) states.

**Runner abstraction** (`daemon/src/runners/runner.ts`): `start/send/interrupt/setPermissionMode/respondPermission/stop` + events (status, delta, permission request/resolved). ClaudeSdkRunner hosts one long-lived `query()` per attached session fed by an async-iterable input queue (multi-turn without re-invoking). `canUseTool` parks a promise keyed by requestId → `permission.request` notification → resolved by `permissions.respond`; deny-on-timeout (10 min) so a headless daemon never hangs. Fresh sessions pass `Options.sessionId`; resumed ones pass `resume`.

**Created-session bookkeeping:** `sessions.create` attaches a runner before any transcript exists; the server tracks these in a `created` map (list/subscribe/send work immediately, SessionFeed serves an empty snapshot and starts draining when the file appears) until the store sees the transcript.

**Composer interruption and queue:** Ordinary busy submissions remain in the webview queue. “Interrupt and send” stages one replacement through the additive `sessions.interruptAndSend` RPC; the daemon waits for both successful interruption and the same runner's idle event before sending it. Codex interruption stays busy until the terminal turn notification. The webview holds other queued messages and protects the replacement until explicit host acceptance; failures restore the draft or queued message with attachments. Pending replacements fail on runner exit, session removal, or daemon shutdown. An already-idle queued release uses ordinary send/resume behavior.

**Observer:** watches `~/.claude/sessions/<pid>.json`, `daemon/roster.json`, `jobs/*/state.json`, `daemon-auth-status.json`. One prioritized `deriveStatus()`: authRequired → our runner → live pid entry (procStart-validated) → job state → cold tail. One-live-driver rule: `sessions.resume` refuses while an external process is busy on the session.

**Backpressure:** streaming deltas coalesce on a ~40ms flush timer per session before hitting the WS.

**Diff viewing:** CC keeps full pre-edit file contents at `~/.claude/file-history/<sessionId>/<hash>@vN` where hash = first 16 hex chars of sha256 of the absolute file path (verified against real data). The daemon serves versions over `fileHistory.versions/read`; the extension's `vsagent-fh` TextDocumentContentProvider feeds `vscode.diff` (before = that edit's backup, after = next backup or the on-disk file).

**Shared edit presentation:** Compatible Claude and Codex file edits use `EditCards` and the same `DiffCard`, with one directly expandable row per file (mock 13a). Provider adapters preserve operation and rename metadata in `ToolFileView`; session-root context supplies relative display paths. File edits stay out of generic tool-run folds. Keep provider differences in data and supported actions, not separate renderers: Claude backup diffs and Codex file navigation share the same card layout.

**Key gotchas with reasons:**

- The SDK suppresses its stream_event messages when `query()` runs inside a vitest worker; that is why `daemon/test/live.test.ts` spawns the built daemon as a subprocess. Do not move it in-process. Root cause never identified (SDK 0.3.226); characterize before upgrading if it matters.
- The SDK cannot find its own CLI binary from inside an esbuild bundle, so claude-sdk.ts resolves the user's installed `claude` via `command -v` and passes `pathToClaudeCodeExecutable`; `VSAGENT_CLAUDE_EXECUTABLE` overrides.
- The runner loads `settingSources: ['user', 'project', 'local']` so hooks, skills, and permission allowlists behave identically to the terminal CLI — which also means allowlisted tools never produce permission cards.
- `tsc -b` is incremental and once kept a hand-edited `out/` file alive; delete tsbuildinfo files if output looks stale.

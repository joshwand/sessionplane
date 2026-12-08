# System Architecture

Maintenance: review this overview as implementation tasks land, per the Memory
section of `AGENTS.md`. Keep shipped architecture here and detailed component
designs in [`../knowledgeBase/designs/`](../knowledgeBase/designs/); distinguish
approved plans from implemented behavior.

```text
VS Code extension ── authenticated loopback WS JSON-RPC ── daemon
    │                                                       ├─ Claude SDK runners + disk feeds
    ├─ React chat panels                                    ├─ pooled Codex app-server children
    └─ React sidebar                                        ├─ recursive task registry/service (opt-in)
         typed postMessage bridge                           └─ detached job services (opt-in)
                                                                ├─ per-job supervisor processes
                                                                └─ observed user processes (no control)
Claude-owned history: ~/.claude (read-only to our store)
SessionPlane metadata, task/job state and logs: ~/.sessionplane (SESSIONPLANE_HOME override)
```

The six workspace packages separate protocol, transcript IO, shared session-view
logic, daemon, VS Code host, and webview rendering. See [repo structure](repoStructure.md).

**Daemon lifecycle:** extension checks `~/.sessionplane/daemon.json` ({port, token, pid, version}), probes `/healthz`, spawns detached (`unref()`, env scrubbed of NODE_OPTIONS/VSCODE_INSPECTOR_OPTIONS) if stale, unless `daemon.lock` shows another daemon still starting. A failed first connect retries with backoff until connected; the spawn wait is extended while the lock has a live owner. The daemon survives VS Code quitting because SDK `query()` loops live in it. Build stamps detect an outdated daemon; `sessionplane.restartDaemon` offers an explicit restart with active-session confirmation and a force path. Build stamps are `<gitSha>.<builtAtMs>`, compared by build time. Restart refuses when the running daemon is newer than the window's bundle (reload the window instead). After reconnecting it checks the build it landed on: if another window's older extension respawned its own bundle first, it shuts that daemon down too (same busy and force rules) and retries a bounded number of times, then reports the build that keeps returning and the likely cause. Rebuilding does not replace a running process automatically. The detached launch recovers the login-shell PATH (including available asdf shims) so provider/MCP subprocesses can resolve their commands. File logging writes `daemon.log` under the state directory; the extension pipes daemon stderr only to detect a refused startup migration. Daemon startup first runs a one-time migration of a legacy `~/.vsagent` into `~/.sessionplane`, refusing (and surfacing the reason in VS Code) while anything from the old installation is still alive; see [daemon-lifecycle.md](../knowledgeBase/designs/daemon-lifecycle.md).

**Legacy settings import:** on activation, `legacy-settings.ts` (VS Code binding in `legacy-settings-host.ts`) copies the 12 legacy `vsagent.*` settings to `sessionplane.*` once per scope, from `inspect()` values: user (flag in globalState), workspace (flag in workspaceState) and each folder of a multi-root workspace (folder-URI list in workspaceState). It copies only where the new key is unset at that scope, never deletes old entries, and skips scopes a key's declared scope forbids (`LEGACY_SETTING_SCOPES`, checked against the manifest by a unit test). A pass with a real write failure is not marked done and retries on the next activation. It runs unawaited; settings are read on demand, so nothing caches them before the import. Extension-scoped globalState, SecretStorage and webview localStorage from `joshwand.vsagent` are not migrated.

**Daemon ownership:** all windows share one daemon per `SESSIONPLANE_HOME`. Before opening a server, the daemon atomically claims a prepared, nonempty `daemon.lock` directory and holds it through shutdown. Stale recovery removes only the proven-dead owner record; registration writes are atomic. Shutdown drains watchdog activity before releasing ownership, and orphan retirement preserves running and needs-input sessions. Old loaded extension hosts must be reloaded to adopt this protocol. See [local daemon lifecycle](../knowledgeBase/designs/daemon-lifecycle.md).

**Claude rendering, dual sources and one reducer:** completed items always come from the transcript on disk through SessionFeed (identical for attached and external sessions); the runner only contributes streaming deltas, status, and permission requests. SessionFeed uses the transcript `ChainReducer` for persisted items and watches sidecars to attach or refresh nested lanes in place; runner deltas are transient overlays, not a second source of completed items.

**Codex rendering and connection ownership:** Codex history and live items come from the app-server protocol, through CodexFeed and codex-items, rather than the Claude JSONL reducer. The daemon owns a connection pool shared by the catalog, feeds, and runners. Sessions with the same environment/configuration share a long-lived child; provider credential overlays get isolated children. Closing a session releases its lease; daemon shutdown terminates the pool. Read feeds receive profile connection notifications as well, filtered by thread ID. Generated protocol types are vendored from the installed CLI with `node scripts/vendor-codex-bindings.mjs`. A version mismatch warns and continues. `daemon.status.codex` distinguishes unavailable, signed-out, error, and available (including empty catalog) states. Session-runner pool entries launch `codex app-server --listen unix://<tmp>/sessionplane-codex-*/app-server.sock` and connect with WebSocket over that socket (`runners/codex-socket.ts`). Catalog, feed and model-list probes stay on stdio. The socket server does not exit on stdin EOF, so each socket directory has a `server.json` recording the server and owner-daemon pids with their start times. At startup, `sweepOrphanedCodexServers` (`runners/codex-orphans.ts`) kills only servers whose owner is gone and whose pid, start time and command line still match, then removes their directories. For now servers still die with their daemon. Keeping them alive across restarts and resuming threads is TASK-9.6.

**Runner abstraction** (`daemon/src/runners/runner.ts`): `start/send/interrupt/setPermissionMode/respondPermission/stop` + events (status, delta, permission request/resolved). ClaudeSdkRunner hosts one long-lived `query()` per attached session fed by an async-iterable input queue (multi-turn without re-invoking). `canUseTool` parks a promise keyed by requestId → `permission.request` notification → resolved by `permissions.respond`; deny-on-timeout (10 min) so a headless daemon never hangs. `sessions.subscribe` also returns the daemon's pending permissions; the webview replaces its permission cards from that list on each snapshot and drops all cards once the session is idle or done. An errored session keeps its cards, because a recoverable error leaves the runner attached; when the daemon drops a dead runner's requests, each card clears through `permission.resolved`. Against an older daemon that omits the list, a snapshot keeps existing cards for a live session and clears them for idle, done or error. Fresh sessions pass `Options.sessionId`; resumed ones pass `resume`. A Claude session's `project.rootPath` is its last recorded transcript cwd (used for grouping); the transcript store also records `launchCwd`, the first cwd whose mangled path names the transcript's project directory. `sessions.resume` and the quota-switch runner replacement spawn through `resolveResumeCwd` (`daemon/src/resume-cwd.ts`): the last cwd if it still exists, else `launchCwd`, else an RPC error naming the missing directories, because a spawn into a deleted directory (such as a removed agent worktree) fails with ENOENT, which the SDK misreports as a native-binary launch failure. The runner declares `perTaskStopAffordance`, so `interrupt` ends only the current turn and spares background agents; `stop` stops each tracked running task (bounded wait) before closing the query. `RunnerEvents.onStatus` carries an optional `recoverable` flag for status `error`: ClaudeSdkRunner sets it for a failed turn result, because the CLI and consume loop keep running. The daemon then records and broadcasts the error detail but keeps the runner attached, so permissions, send, interrupt, profile switches and job-completion delivery still reach it, and the next turn clears the error. A consume-loop failure (including one following a recoverable error) or exit carries no flag, and the daemon detaches the runner and drops its pending permissions. CodexRunner does not set the flag yet (TASK-119). An attached runner that stays idle with no turn, background task, pending permission, profile switch, staged interrupt-and-send or subscribed client is stopped after a grace period (`IdleRelease`, 30 minutes, `SESSIONPLANE_IDLE_RELEASE_GRACE_MS`, 0 disables); the next send resumes it. See [agent lifecycle](../knowledgeBase/designs/agent-lifecycle.md).

**Runner process control:** quota fallback, `profiles.set` and user restart share one stop-and-reattach path, `DaemonServer.replaceRunner`, described by the `RunnerProcessControl` interface in `daemon/src/runner-process-control.ts`. `restartRunner(sessionId)` reattaches the same session id, keeping the model, subagent model, permission mode and profile. It refuses when no runner is attached, a turn or background task is running, permissions are pending, a switch is in flight, or the working directory is unknown. If reattach fails, queued sends are reported as undelivered and the session is set to error with the reason. No RPC or UI exposes restart yet (TASK-46). The seam is where a per-session supervisor will plug in.

**Runtime host core (not yet wired; named runner supervisor in code):** `daemon/src/supervisor/` holds a generic detached process that owns one stdio child so it can outlive the daemon. It appends child output to a segmented on-disk log bounded by soft and hard size caps (`output-log.ts`), serves a 0600 Unix socket in a 0700 directory guarded by a pid lock, and replays output from a client's acknowledged record offset before streaming live. One client is attached at a time: a new attach replaces the old one. It runs its child in a separate process group and ends it on a client's stop frame or after an idle timeout with no client attached, recording the exit reason in `exit.json`. `status.json` records the pid, process start time and an attach token that a client must present; `discovery.ts` finds runtime hosts after a daemon restart and verifies each by pid plus start time. It parses no provider protocol, and `protocol.ts` defines the frames and log layout. No runner uses it yet. A client whose acknowledged offset has been trimmed is refused with a typed retention-gap frame. Claude hosting and daemon wiring of discovery (TASK-9.5) and restart from transcript (TASK-9.11) remain. See [agent lifecycle](../knowledgeBase/designs/agent-lifecycle.md) section 6.9, and 6.10 for the proposed cloud placement inside a sandbox.

**Copilot inference for Claude sessions (feature branch `feature/task-159-copilot-inference` only):** `daemon/src/copilot-proxy.ts` is a loopback HTTP proxy that lets a Claude SDK session send Anthropic Messages requests to GitHub Copilot's API without seeing the GitHub token. It binds 127.0.0.1 on an OS-assigned port, rejects a foreign `Host` or any `Origin`, and authenticates each request by a per-session credential it issues and revokes. It answers `/v1/messages/count_tokens` itself with 501 and forwards `/v1/messages` with model IDs and `anthropic-beta` unchanged through an outbound header allowlist (SessionPlane User-Agent, `X-GitHub-Api-Version`, never a first-party client identity), refuses upstream redirects, relays SSE frame by frame, converts Copilot error bodies to Anthropic envelopes, and records per-session usage including Copilot credits. The upstream comes from `daemon/src/copilot-capi.ts` (`CopilotApiClient`): it discovers the Copilot API base URL from `api.github.com/copilot_internal/user`, caches it for 30 minutes per token hash, fetches the Claude model catalog with policy states, and on an upstream 401 gets a fresh token and lets the proxy retry once. The token sits in memory in `GitHubCredentialHolder` (`daemon/src/copilot-credential.ts`), which also reads it from `gh auth token` when that source is chosen. With `SESSIONPLANE_COPILOT_INFERENCE=1`, `CopilotInferenceService` (`daemon/src/copilot-inference.ts`) owns one holder and one client per daemon and serves `copilotInference.setCredential` (source `vscode` with a token or `clear`, or source `gh`, where the daemon runs gh itself), broadcasts `copilotInference.credentialNeeded` when the VS Code source needs a fresh token, advertises the `copilotInference` capability, and reports `DaemonStatus.copilotInference` (`disabled`, `signed-out`, `no-copilot`, `unavailable`, `checking`, `available`) without waiting on the network. A profile with `transport: 'copilot-proxy'` (optional `slotModels`) launches through `CopilotTransport` (`daemon/src/copilot-transport.ts`): the daemon refuses the launch before any runner starts when the flag is off or the account is signed out, has no Copilot or cannot be reached; otherwise it starts the shared proxy, issues a credential per runner launch (revoked on exit, unrecoverable error, stop, idle release, replace, failed launch and daemon close), closes the proxy 60 s after the last Copilot session, and `resolveProfile` points the SDK at the proxy with the default-model variables taken from slot models or enabled catalog models. The proxy also serves `GET /v1/models`. On the TASK-159.5 integration branch, `daemon/src/discovery/copilot.ts` serves `models.discover` for the transport from the client's catalog (credit prices from `/models` billing, disabled and integrator-refused models marked `unavailable`), the proxy reports per-response usage to the server, which persists it in `copilot-usage.json` (`CopilotUsageStore`), publishes `Session.copilotUsage` and counts Copilot runs' spend as credits x $0.01 instead of the SDK estimate. Copilot profiles are excluded from quota fallback chains. The extension side (`extension/src/copilot-inference.ts`, TASK-159.4) owns the machine-scoped settings `sessionplane.copilotInference.enabled` and `tokenSource`, the shipped `github-copilot` preset (`COPILOT_INFERENCE_PRESET` in the protocol package, labelled "(unofficial)"), and the versioned one-time risk notice (acceptance in `globalState`). The preset is offered by `activePresets` only when the setting is on and the workspace is trusted. The extension adds `SESSIONPLANE_COPILOT_INFERENCE=1` to the daemon environment at spawn, and before every create, resume and profile switch onto the transport it runs `CopilotInferenceService.prepareLaunch`, which shows the notice, obtains the GitHub session (`vscode.authentication.getSession`, or asks the daemon to run gh), pushes it with `copilotInference.setCredential`, and turns the daemon's status into a repair message. It refreshes the token on `onDidChangeSessions`, on daemon connect and on `credentialNeeded`, and only after the notice is accepted. See [Copilot inference for Claude sessions](../knowledgeBase/designs/copilot-claude-transport.md).

**Model lists:** `models.list` answers from the session's own runner, another live runner with the same provider and profile, or a per-provider cache of unprofiled lists persisted to `model-list-cache.json` (atomic writes); profiled sessions get their catalog from the extension instead (configured entries at once, then live entries through `models.discover`, never for untrusted workspace profiles; see [model picker](../knowledgeBase/designs/model-picker.md)), and an unknown session gets an empty list. When no list is saved for a provider, the daemon fetches one in the background after startup with a short-lived process (Claude: `supportedModels()` on an input-less query with user settings only and `persistSession: false`; Codex: `model/list` on a thread-less app-server), bounded by a timeout that aborts the process. A model picked on a session with no runner is held by the extension and passed as `sessions.resume`'s `model`; resume applies it to an already-attached runner as well. The composer and settings model pickers share one webview component, `ModelCombobox` (searchable, virtualized, keeps the current value pickable, star toggles). The daemon owns per-profile (per-provider when unprofiled) starred and recent model IDs in `model-shortlist.json`, records a recent whenever a model is set on a session, and serves them through `models.shortlist.get`/`.star` with a `models.shortlistChanged` broadcast and the `modelShortlist` capability (so `DaemonStatus.capabilities` is always present); the extension relays them to the composer (keyed `modelShortlist` messages) and settings (`settingsModels.shortlist`, `settingsModelShortlist`), and the composer opens to current, starred and recent models above 25 entries. See [model picker](../knowledgeBase/designs/model-picker.md).

**Native session commands:** `commands.list` accepts a provider and advertises `/compact` and `/rename [name]` for Codex. The composer uses typed `sessions.command` routing for attached idle threads; the runner owns `thread/compact/start`, excludes overlapping sends, and relies on existing turn events for completion. Request refusal restores the draft; CodexFeed supplies the authoritative compaction boundary, while runner notifications preserve context accounting. Explicit rename uses `thread/name/set` without a model turn; bare rename runs a bounded structured naming turn in an ephemeral fork under the current model, then applies its title to the source thread. The runner reserves the source during generation and cancels helper work on interruption or failure; provider name notifications refresh session titles, and catalog projections prefer persisted thread names. See [Codex compact command](../knowledgeBase/designs/codex-compact-command.md) and [Codex rename command](../knowledgeBase/designs/codex-rename-command.md).

**Created-session bookkeeping:** `sessions.create` attaches a runner before any transcript exists; the server tracks these in a `created` map (list/subscribe/send work immediately, SessionFeed serves an empty snapshot and starts draining when the file appears) until the store sees the transcript.

**Live session titles:** Claude titles come from transcript `custom-title`, `ai-title` and `summary` lines (store precedence custom-title > ai-title > summary > first prompt). A live SessionFeed reports newly appended title lines through `onTitleMarker`; the server debounces per session, invalidates the session cache and republishes `session.updated`, which updates the panel tab title and the sidebar row. Only sessions with an open feed (an open tab) update live; others pick up the title on the next listing. Codex titles publish from `thread/name/updated` notifications.

**Session read state:** the daemon owns per-session read/unread state in `read-state.json` under the SessionPlane home (`ReadStateStore`, seeded on first creation so existing history starts read). It stamps `Session.unread` on every published session: unread once a turn has ended or the session entered needs-input after the read watermark, or after an explicit mark-unread. `sessions.markRead` updates the store and republishes the sessions. Chat panels visible in a focused window mark their session read; the sidebar renders the dot, counts and actions from `Session.unread` and keeps no state of its own. Archive, pin and filters never touch it. See [session read state](../knowledgeBase/designs/session-read-state.md).

**Session listing cost:** `ClaudeStore.scanAllSessions` reads a bounded head and tail of each transcript, and caches each result per path while the file's size and mtime are unchanged, so an unchanged transcript costs one stat per scan. Entries are evicted when a successful directory listing no longer shows the file. The daemon's `SessionService` adds a 5 s TTL cache over the whole listing; with that per-file cache, an expired TTL triggers a stat sweep, not a re-read of every transcript.

**Composer interruption and queue:** Ordinary busy submissions remain in the webview queue. “Interrupt and send” stages one replacement through the additive `sessions.interruptAndSend` RPC. The daemon first reads `Runner.turnActive`, which reports whether a turn is running, separately from `status` (a Claude runner reports running while background tasks run). With no active turn it sends the replacement as an ordinary send, without interrupting, and queues it like `sessions.send` while a profile switch is in flight. With an active turn it interrupts, then dispatches by runner capability: a runner declaring `Runner.sendsAfterInterruptAck` (Claude) sends as soon as the interrupt resolves and lets the SDK input queue order it against notification-started turns; others (Codex, which stays busy until `turn/completed`) wait for the runner's idle event. Claude's interrupt denies any pending permission request so the session can reach idle. The CLI reports a turn interrupted that way as a result of subtype `error_during_execution` (abort reason `permission-stop`); `ClaudeSdkRunner` marks an interrupt made with permissions pending, and the next result it consumes (the interrupted turn's own) is not surfaced as an error and leaves status untouched, so a replacement turn already running is unaffected. Any other `error_during_execution` still surfaces. Both waits are bounded at 20 seconds (below the extension's 30-second RPC timeout); the wait-for-idle timeout says the turn has not finished after interrupt, and a timed-out replacement is discarded, never delivered later. The webview holds other queued messages and protects the replacement until explicit host acceptance; failures restore the draft or queued message with attachments. Pending replacements also fail on runner exit, session removal or daemon shutdown. An already-idle queued release uses ordinary send/resume behavior.

**Claude observer:** watches `~/.claude/sessions/<pid>.json`, `daemon/roster.json`, `jobs/*/state.json`, `daemon-auth-status.json`. One prioritized `deriveStatus()`: authRequired → our runner → live pid entry (procStart-validated) → job state → cold tail. One-live-driver rule: `sessions.resume` refuses while an external process is busy on the session.

**Provider profiles and launch environment:** the extension resolves scoped settings and
SecretStorage and records session-to-profile IDs for resume. Ordinary New Session
chooses the agent and uses its configured default profile; New Session with Provider
opens the explicit picker, with each agent's enabled default first. Invalid or disabled
defaults require repair rather than silently using CLI authentication. The daemon composes ambient → session → profile → derived
provider variables. The daemon projects and persists the active profile ID for both
single-profile sessions and fallback chains; credentials remain in memory and the
identity follows Codex thread-ID remapping. Explicit CLI-auth launches clear it. Codex
connection leases are isolated by environment/configuration. Daemon quota fallback
can stop/reattach and replay with compatible model translation, but the extension
still does not supply the configured fallback chain on create/resume. Manual live
switching between profiles of the same agent goes through `profiles.set` and the
composer's idle-only profile picker; quota and manual switches share the daemon's
`switchProfile` stop/reattach path, and the preview and switch share one model
translation in `protocol`. Cross-agent switching is not implemented. See [provider profiles](../knowledgeBase/designs/session-profile-selection.md).
Machine-scoped `disabledProviderProfiles` filters new-session and composer choices;
the extension rechecks visibility before launching or switching. Definitions and
recorded session profiles remain available for existing-session resume. Settings
exposes an Enabled on this machine control; its host refuses disabling primary or
fallback references in any available scope until those references are removed.
Shipped preset catalogs can be overlaid with live provider model lists by the daemon's
`ModelDiscoveryService` (adapter interface, TTL cache, fallback to the shipped catalog,
merge via `withCatalogOverrides()`). The additive `models.discover` RPC exposes
validated profile discovery through OpenRouter and explicit OpenAI-compatible adapters with source/error
status. Catalog entries may carry provider-reported context length and pricing,
never estimated. Explicit provider requests to `models.list` serve CLI-auth catalogs without
creating a conversation or borrowing a session-specific runner environment. See
[model catalog discovery](../knowledgeBase/designs/model-catalog-discovery.md).

**Settings editor:** a singleton VS Code webview edits Session defaults, Providers and Environment
through typed messages in `session-view`. The extension's settings service validates
scoped sparse writes and SecretStorage operations, retains per-target conflict
baselines, and serializes its mutations. Scoped defaults and advanced profile forms use the same contract. Model pickers
request daemon catalogs independently of mutation state; refresh preserves saved choices
and manual IDs, and request generations fence stale responses.
The host adapter orders external refreshes;
the React forms keep transient drafts and never receive stored secrets. Configuration
and credential writes report separate outcomes. Native settings and existing secret
commands remain compatible. See [custom settings](../knowledgeBase/designs/custom-settings-window.md).

**Recursive tasks:** `TaskRegistry` persists root-qualified identities and lineage;
`TaskService` reconciles bounded Claude sidecar evidence or Codex thread metadata,
serves paginated snapshots, and publishes revisioned updates. A session's published
`tasks` come from the runner only while that runner is attached (`this.runners`);
otherwise the daemon uses `ColdTaskCache`, which infers running/closed from sidecar
mtimes (45 s window) and is re-checked by the periodic waiting-session tick so
quiet subagents are pushed as closed. Claude's live tracker preserves background
and unclassified tasks across parent-turn completion; only explicitly foreground
tasks are provisionally settled there. Session status pushes re-read the attached
runner's current aggregate activity after asynchronous lookup, while foreground
controls retain raw turn events. See [agent lifecycle](../knowledgeBase/designs/agent-lifecycle.md).
Canonical transcript
resolution revalidates the target; permission responses retain their exact owning
session/request identity. Current recursive adapters advertise no verified Stop
authority; `tasks.stop` refuses rather than interrupting an inferred parent.
Legacy runner task controls are a separate contract.

**Detached jobs:** `JobRegistry` owns durable metadata and recovery/audit records.
`ManagedJobs` launches and reconnects independent authenticated per-job supervisors;
the supervisor owns its child and output writer, so daemon disconnection need not
end capture. `AdoptedJobs` observes same-user process identity and optionally tails
an explicitly allowed log without acquiring signal authority. PID alone never
grants control. Managed output operations go through the owning supervisor;
observed output is daemon-owned. `JobOutputDisk`/`JobOutputStore` provide bounded,
recoverable byte cursors and per-session unread watermarks. `JobOutputBudget` and
resource services reserve aggregate capacity durably across independent writers;
retirement coordinates drained owners, receipts, metadata and grant release.
TASK-74 remains an open defect: observed jobs without logs can lack terminal-output
evidence and fail expiry, retaining a slot.

**Manual delivery:** `JobSampleContextBuilder` constructs bounded attributed text;
`JobSessionDelivery` requires an attached idle target and observes the exact visible
user item in its authoritative feed. `JobDeliveryReceipts` persists delivery intent
and acceptance before advancing the reader watermark. A successful send call alone
is not acknowledgement; ambiguous delivery cannot silently consume unread output.
Viewing a tail never acknowledges the agent reader.

**Completion delivery:** managed `jobs.spawn` callers may opt into `deliverOnExit`
for the originating session. `JobCompletionDelivery` checks retained terminal jobs
on lifecycle and session availability events, waiting for an attached idle runner.
It reuses bounded samples and shared receipts; a durable completion identity
prevents duplicates even with zero unread bytes or an uncertain send. The optional
job completion projection supplies dock feedback. Shutdown and retirement drain
automatic delivery. Periodic sampling is independent and remains gated. See
[completion delivery](../knowledgeBase/designs/detached-job-completion-delivery.md).
Codex resume preserves the provider's active status and newer notifications,
so reconnecting an active thread does not open an idle delivery window.

**Shared work UI:** `ChatPanels` obtains task/job snapshots and routes revisioned
notifications. One webview `WorkProjection` supplies both `BackgroundWorkDock`
and `ComposerWorkSummary`; reconnect/sequence gaps fence controls and retain stale
facts until refresh. The dock shows jobs and running explicitly-background tasks; the
composer combines blocking, delegated and detached summaries without making jobs
block Send. Claude discovery classifies a subagent as background from the spawn's
`run_in_background` input or a structured async-launch tool result, and leaves it
unknown when neither is in the transcript window it reads. When task-tree inspection is unavailable, the composer uses current
`Session.tasks` for a scoped agent count and expandable agent details. Inspection
opens Codex child conversations or the Claude sidecar reader through existing
provider routes; this fallback does not infer lifetime or execution controls.
Manual Feed/Sample, off/manual sampling and target-specific Stop are
implemented. Empty background sections are hidden. Terminal log handoff is not
implemented; periodic sampling remains separately gated.

**Availability boundary:** recursive tasks and detached jobs default on; `SESSIONPLANE_DETACHED_JOBS=0`
turns both off as an emergency opt-out (tests/embedders can set the server options independently).
The daemon advertises capabilities only after the corresponding stores initialize.
Clients must distinguish unsupported/unavailable from an empty projection. There is
no periodic-sampling capability advertised. The approved contracts, delivered
components, remaining UI decision and recovery limits are in
[the detached-work design](../knowledgeBase/designs/m3-detached-work.md).

**Search and navigation:** Claude full-transcript search uses bounded reads and a
stat-validated in-memory cache, without a persistent index. Codex search uses the
app-server and opens threads when no item target is provided. In-panel Find uses
VS Code's native webview find widget over rendered content, not the entire paged
history. See [transcript search](../knowledgeBase/designs/transcript-search.md).

**Chat Markdown media:** Markdown image paths are read by the extension host
(`image-reader.ts`) on a `readImage`/`imageResult` exchange and returned as data: URIs,
so the webview CSP and resource roots stay narrow. The webview's `markdown-images.ts`
owns the per-panel image cache and decides which sources load; remote https images from hosts in the machine-scoped
`sessionplane.remoteImageHosts` setting are fetched by the extension host
(`remote-image-fetch.ts`, `fetchImage` message) and also returned as data: URIs, so no
webview contacts a remote host. `markdown-mermaid.ts` renders closed mermaid fences through a lazily
loaded mermaid chunk and injects the separately sanitized SVG after the main pass.
File paths mentioned in prose are linkified only after the host confirms them as
regular files or directories inside the session root or the home directory (`resolve-paths.ts`, `resolvePaths` message;
webview cache in `markdown-paths.ts`). Clicking a directory link shows a quick-pick of its entries (`directory-pick.ts`).
See [chat Markdown media](../knowledgeBase/designs/chat-markdown-media.md).

**Backpressure:** streaming deltas coalesce on a ~40ms flush timer per session before hitting the WS.

**Send latency tracing:** `SESSIONPLANE_TRACE_LATENCY=1` in the daemon and extension host environments logs per-hop send timings keyed by the optional `clientMessageId` on `sessions.send`/`sessions.interruptAndSend`: extension marks in the chat panel log, daemon RPC/runner-send and feed user-item marks (with watcher trigger source) in `daemon.log` via `daemon/src/latency-trace.ts`. Off by default with no behaviour change. The webview always mints a UUID `clientMessageId` per composer submission (a queue-item field separate from the queue row id) and sends it with send/interruptAndSend. With tracing on, the panel tells the webview through a `traceConfig` message on `ready`; the webview records submit, post, append and first-paint marks and posts one `latencyTrace` message per send, which the panel logs. Until the runners echo the id, the webview pairs a send with the next appended user item, which is approximate. See TASK-13.

**Diff viewing:** CC keeps full pre-edit file contents at `~/.claude/file-history/<sessionId>/<hash>@vN` where hash = first 16 hex chars of sha256 of the absolute file path (verified against real data). The daemon serves versions over `fileHistory.versions/read`; the extension's `sessionplane-fh` TextDocumentContentProvider feeds `vscode.diff` (before = that edit's backup, after = next backup or the on-disk file).

**Shared edit presentation:** Compatible Claude and Codex file edits use `EditCards` and the same `DiffCard`, with one directly expandable row per file (mock 13a). Provider adapters preserve operation and rename metadata in `ToolFileView`; session-root context supplies relative display paths. File edits stay out of generic tool-run folds. Keep provider differences in data and supported actions, not separate renderers: Claude backup diffs and Codex file navigation share the same card layout.

**Key gotchas with reasons:**

- The SDK suppresses its stream_event messages when `query()` runs inside a vitest worker; that is why `daemon/test/live.test.ts` spawns the built daemon as a subprocess. Do not move it in-process. Root cause never identified (SDK 0.3.226); characterize before upgrading if it matters.
- The SDK cannot find its own CLI binary from inside an esbuild bundle, so claude-sdk.ts resolves the user's installed `claude` via `command -v` and passes `pathToClaudeCodeExecutable`; `SESSIONPLANE_CLAUDE_EXECUTABLE` overrides.
- The runner loads `settingSources: ['user', 'project', 'local']` so hooks, skills, and permission allowlists behave identically to the terminal CLI — which also means allowlisted tools never produce permission cards.
- `tsc -b` is incremental and once kept a hand-edited `out/` file alive; delete tsbuildinfo files if output looks stale.

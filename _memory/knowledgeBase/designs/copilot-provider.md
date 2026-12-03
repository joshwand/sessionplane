# Copilot provider

Status: approved 2026-12-01 (TASK-160.2). Subtask 1 (TASK-160.3: flag, SDK wrapper,
pool, bundling) is implemented and merged into the integration branch `task-160-integration`
(section 10), as are subtasks 2 to 6 (TASK-160.4 to 160.8: runner and feed,
permissions and interruption, item adapters, extension and webview provider
generalisation), subtasks 8 and 11 (TASK-160.10 models and context, TASK-160.13
catalog), the first half of subtask 7 (TASK-160.9: status states and the runtime-path
setting; the download is outstanding) and the subtask 10 investigation (TASK-160.12,
outcome approved). No Copilot code is on main yet. Evidence: the TASK-160.1 spike
(`spikes/copilot-sdk/FINDINGS.md` and `drive.mjs`, on branch
`worktree-agent-a9602e7179fcb80eb` until merged), SDK 1.0.34 type definitions
(`dist/types.d.ts`, `dist/session.d.ts`, `dist/generated/rpc.d.ts`,
`dist/generated/session-events.d.ts`), and
[GitHub Copilot facts](../reference/github-copilot.md). Markers: **[V]** observed
by the spike against a real account; **[T]** present in the SDK types, not run;
**[A]** design assumption.

Core-loop parity means the same as in [Codex parity](codex-parity.md): chat,
streaming, approvals, interruption, model selection, token accounting, supported
attachments, paging and search have usable Copilot paths. Claude-only controls are
hidden or explain why they are absent.

## Decisions

1. **Runtime distribution.** The runtime is downloaded on demand into extension
   global storage, pinned by version and by the sha512 integrity npm publishes for
   each platform package, read from registry metadata for all six platforms (so no
   tarball needs downloading to pin it). Per-platform VSIXs are rejected
   (each carries a 184 MB binary and multiplies the publish matrix). Reusing an
   installed `copilot` CLI is rejected (version skew with the pinned SDK, and no
   control over what the user has installed).
2. **Session store.** The shared default `~/.copilot` store, so Copilot CLI and VS
   Code sessions are listed. A session driven by another process is badged, opens
   read-only, and resume or send asks for confirmation instead of being refused
   (section 4; approved after the subtask 10 investigation).
3. **Built-in GitHub MCP server.** On by default, controlled by
   `sessionplane.copilot.githubMcpServer` (default true). When false, the runner
   passes the server name in `disabledMcpServers` [T, session config, exact names].
   The server's registered name is `github-mcp-server` [V]: after the first send,
   `session.rpc.mcp.list()` reports it with source `builtin` and the URL
   `https://api.individual.githubcopilot.com/mcp/readonly`. Before any send the list
   is empty, and no `mcp.*` events reach the session event stream. `githubMcpToolConfig` only tunes toolsets, it cannot
   disable the server.
4. **Telemetry.** The runtime's OpenTelemetry output is kept off. `TelemetryConfig`
   (`CopilotClientOptions.telemetry`) has no off switch: it only sets exporter
   fields, and omitted fields inherit the application environment. The pool
   therefore passes an empty exporter (no `otlpEndpoint`, `captureContent: false`),
   strips `OTEL_*` and `COPILOT_OTEL_*` variables from the runtime's environment,
   and registers no `onGitHubTelemetry` handler [T]. What the runtime sends on its
   own, independent of these options, is unverified (section 9).

## 1. Provider choice

Use `@github/copilot-sdk`, not Copilot CLI over ACP (TASK-9.8). The SDK resumes
with caller-chosen IDs [V], holds a pending permission handler [V], allows a second
client on a live session [V], lists models with prices [V], and accepts a
`gitHubToken` per client or per session [T]. ACP has no documented resume and
needs a separate CLI install. TASK-9.8 remains a generic adapter if built. Isolate
the import in `packages/daemon/src/runners/copilot-sdk.ts` so the pending rename to
`@microsoft/copilot-sdk` touches one file.

## 2. Runner: `CopilotRunner` (`packages/daemon/src/runners/copilot.ts`)

Implements `Runner` from `packages/daemon/src/runners/runner.ts` with `kind: 'copilot'`.

| Runner member | SDK mapping | Notes |
| --- | --- | --- |
| `start({fresh})` | `client.createSession({ sessionId, model, workingDirectory: cwd, streaming: true, onPermissionRequest, onUserInputRequest })` [V] | Returns void: SessionPlane chooses the ID, so no placeholder-key remap as Codex needs. |
| `RunnerStartOptions.profile` | session-level `gitHubToken` or BYOK `provider` [T] | Section 6. |
| `RunnerStartOptions.permissionMode` | initial mode held by the runner for the handler | Section 7; `plan` also sets `agentMode: 'plan'` [T]. |
| `setPermissionMode(mode)` | stores the mode read by the permission handler; `plan` calls `session.rpc.mode.set` [T] | No SDK session setting exists for the other modes. |
| `respondPermission(requestId, decision)` | resolves the parked handler promise with the result from section 7 | Returns false for an unknown or already resolved `requestId`. |
| `start` (resume) | `client.resumeSession(id, sameConfig)` [V] | Handler and model re-supplied [V]. `suppressResumeEvent` only if the `session.resume` line is noisy. `continuePendingWork` off until tested. |
| `send(text, attachments)` | `session.send({ prompt, attachments })` | Attachment shapes in section 5 [T]; `mode: 'enqueue'` default [T]. |
| `interrupt` | `session.abort()` | Cancels pending permissions; `session.idle {aborted: true}` within about 10 ms [V]. |
| `sendsAfterInterruptAck` | `false` | Interrupt-and-send waits for `session.idle`, like Codex; about 10 ms in the spike. |
| `turnActive` | true from a send or `assistant.turn_start` to `session.idle`, including while a permission card holds the status at `needs-input` [V] | `session.idle`, not `assistant.turn_end`, because one prompt spans several model turns [V]. Events carrying an `agentId` (subagent events [T]) are filtered out of turn and status tracking. |
| `setModel` / `onModelChanged` | `session.setModel()` [V]; `session.start.selectedModel` [V]; `session.model_change` [T] | |
| `listModels` | `client.listModels()` [V] | Pricing units in section 6. |
| `getContextUsage` / `onContextUsage` | `session.usage_info {tokenLimit, currentTokens}` [V] | |
| `onCostUsd` | not emitted | Prices are AIC units [V] with unconfirmed dollar value; no invented dollar figure. |
| `onDelta` | `assistant.message_delta.deltaContent` to text, `assistant.reasoning_delta.deltaContent` to thinking [V] | `assistant.streaming_delta` carries only `totalResponseSizeBytes` and is ignored. Events carrying an `agentId` produce no deltas. |
| `onNotice` | `session.warning`, `session.info` [T] | |
| `onTasksChanged` | never called | Tasks stay empty until subagents are scoped. |
| `onPermissionModeChanged` | `session.mode_changed` [T] | |
| `compact` / `rename` | `session.rpc.history.compact()` / `session.rpc.name.set()` [T] | Scoped later (section 5). |
| `tasks` / `stopTask` | `subagent.*` events [T] | Scoped later; tasks report an empty list. |
| `stop` | `session.disconnect()`, then release the pool lease | Session stays on disk [V]. |

**Status mapping.** `assistant.turn_start` to running [V]; `permission.requested`
to needs-input and `permission.completed` back to running [V]; `session.idle` to
idle [V]. Between model turns inside one prompt (after `assistant.turn_end`, before
the next `assistant.turn_start`) status stays running: only `session.idle` ends the
turn. `session.error` [T] to error with `recoverable: true` while the client
connection is alive, applying TASK-119's rule from the start. Runtime exit or
JSON-RPC transport close is error without the flag, and the daemon detaches the
runner. `session.warning` and `session.info` [T] go to `onNotice`. The
`session.error` payload carries `message`, `errorType` and optional `statusCode` and
`errorCode` [T]; the runner maps them to the error's `httpStatus`, `errorCode` and
`errorType`. A real `session.error` has not been observed yet (subtask 14).

**Permission parking.** The handler receives `(request, { sessionId })` and has no
`requestId`; the `permission.requested` event carries `requestId` and fires at the
same moment [V]. `toolCallId` is optional on every permission kind in the types [T]
and may be absent on older runtimes. The runner:

1. Parks the handler promise.
2. Pairs it with the `permission.requested` event, in either arrival order. A request
   with a `toolCallId` pairs on it. A request without one pairs FIFO by kind and
   arrival order, cross-checked on payload (for `shell`, `fullCommandText`; for
   `write` and `read`, the path); a payload mismatch is not paired.
3. Uses the event's `requestId` as SessionPlane's `requestId` and emits
   `onPermissionRequest`.
4. Resolves an unpaired handler with `no-result` (see Decision results) after
   a pairing timeout (30 s [A]), and drops an unpaired `permission.requested` event
   after the same timeout, with a notice. Neither side is allowed to wait forever.
5. Rejects a paired request with the same result after 10 minutes without a user
   decision, matching the Claude policy so a headless daemon never hangs. Holds past
   35 s are unverified (section 9).
6. Treats `permission.completed {kind: 'cancelled'}` as resolution and emits
   `onPermissionResolved`.

Tests cover each arrival order (handler first, event first), the missing
`toolCallId` path with two concurrent requests of one kind, and each timeout. The
SDK event is `permission.completed`; SessionPlane's own protocol notification may
still be named `permission.resolved`, and the two are different things.

**Idle release.** The daemon's `IdleRelease` (`packages/daemon/src/idle-release.ts`)
stays the only idle authority. Leave `sessionIdleTimeoutSeconds` unset: it is
server-wide, off by default and ignored by `forUri` [V/T], so enabling it adds a
second, uncoordinated reaper.

**User input.** `onUserInputRequest` and `onElicitationRequest` [T] map to the
ask-user path where it exists; until then they return an explicit "not available"
result rather than a fabricated answer (codex-parity rule; compare TASK-66).

## 3. Process model (`packages/daemon/src/runners/copilot-pool.ts`)

- **Pool.** `CopilotRuntimePool` mirrors `CodexConnectionPool`: one `CopilotClient`
  (one runtime process) per key of runtime path, `baseDirectory`, client-level env
  and client-level token or `useLoggedInUser`. Runner, feed, catalog and model-list
  leases share entries; the last lease closing stops the client after a short
  linger; daemon shutdown stops all.
- **Telemetry.** Decision 4: the pool builds client options with
  `telemetry: { captureContent: false }` and an environment with `OTEL_*` and
  `COPILOT_OTEL_*` removed. The SDK refuses `connection.env` and
  `CopilotClientOptions.env` together, so the pool sets only the client-level `env`.
- **Auth.** With no token, default logged-in-user auth reports
  `authType: "gh-cli"` and a `login` from `getAuthStatus()`, even with a fresh
  temporary `baseDirectory` [V].
- **Feature flag.** The extension adds `SESSIONPLANE_COPILOT=1` to the daemon's
  environment at spawn time when `sessionplane.copilot.enabled` is true. A running
  daemon keeps the environment it started with, so changing the setting takes
  effect at the next daemon start. With the flag off, `models.list` and
  `commands.list` reject `copilot` and `capabilities.copilotProvider` is absent.
- **Memory.** Each runtime is about 184 MB on disk and a similar order in memory
  [A]. One runtime per credential key means a profile with its own token costs one
  more runtime. The last lease closing stops the client after a linger of 60 s [A],
  a named constant; a send inside that window reuses the process.
- **Windows.** Runtime paths use the platform package's `.exe`; session `cwd` and
  catalog `context` paths are normalised for drive letters and backslashes. stdio
  transport on Windows is unverified (section 9).
- **Credentials.** Profiles pass a session-level `gitHubToken` (or session-level
  BYOK `provider`) into a shared runtime; the types describe per-session identity,
  routing and quota [T]. If testing shows inference still uses the client identity,
  fall back to an isolated runtime per credential overlay, the Codex rule.
- **Hosting.** Phase 1 uses `RuntimeConnection.forStdio({ path })` [V]: the runtime
  dies with the daemon, with no orphans or socket bookkeeping. Reject
  `forInProcess()`: experimental FFI, a runtime crash would take down the daemon,
  and no client `env` [V].
- **Surviving daemon restart (scoped later; sibling of TASK-9.6).** Launch the
  runtime detached in TCP mode with a connection token, record `server.json` (pid,
  start time, port, token, owner) as `runners/codex-socket.ts` does, reconnect with
  `forUri('127.0.0.1:port', { connectionToken })` [V for attach], and re-resume live
  sessions. A second `forUri` client received live events [V]; whether it can answer
  permissions is untested and must be proved first. With `forUri` the daemon reaps
  idle sessions itself. The TASK-9.5 runtime host is not needed, since the runtime is
  already a server.
- **Runtime binary and distribution.** The native runtime is about 184 MB per
  platform, in optional packages for darwin, linux, linuxmusl (arm64, x64) and win32
  (arm64, x64) [V]. The extension packages with `vsce package --no-dependencies` and
  bundles the daemon with esbuild (`packages/daemon/esbuild.mjs`), so the SDK's
  platform-package lookup will not resolve from `dist/daemon.mjs` [A]. Resolve the
  runtime path explicitly and pass it to `forStdio({ path })`, in order:
  1. the `sessionplane.copilot.runtimePath` setting (machine scope, forwarded to the
     daemon as `SESSIONPLANE_COPILOT_RUNTIME_PATH` at spawn, so a change needs a
     daemon restart). A configured path that does not exist reports `not-installed`;
     it does not fall through to the later steps [V];
  2. a runtime downloaded on demand into extension global storage, pinned by version
     and sha512 integrity from the platform package's npm metadata (decision 1);
  3. a development fallback (`resolveBundledRuntimePath`). pnpm does not expose the
     platform package (a transitive optional dependency) from
     `packages/daemon/node_modules`, so the fallback resolves it relative to the SDK's
     own entry point and uses `<package>/prebuilds/<platform>-<arch>/copilot-runtime`
     (`.exe` on Windows) [V on darwin-arm64]. It works only where the SDK's
     `node_modules` exist, which excludes an installed VSIX.
- **Bundling.** The SDK bundles into the daemon with no externals, and a pool built
  with the daemon's esbuild options started a runtime and created a session [V]. Two
  constraints: the daemon bundles' `require` banner imports `createRequire` under an
  alias, because the bundled SDK imports `createRequire` itself and a second
  top-level binding fails to parse; and koffi is bundled but never loaded, because
  only in-process hosting uses it (its install script is disabled in
  `pnpm-workspace.yaml` `allowBuilds`). The daemon build writes `dist/daemon.js`;
  the extension build copies it to its own `dist/daemon.mjs`. The bundled daemon,
  started with the flag on and the development runtime resolver, creates a Copilot
  session over RPC and streams a reply [V] (`test/copilot-live.test.ts`, opt-in with
  `SESSIONPLANE_COPILOT_LIVE=1`). `COPILOT_HOME` set in the daemon's environment reaches
  the runtime, because the pool passes the daemon environment through.
- **Distribution risks.** macOS Gatekeeper and signing for a downloaded executable
  (quarantine attribute, notarisation of the binary); download size and time on first
  use, with progress and a resumable download; integrity failure handling (refuse to
  run on an integrity mismatch).
- **Workspace trust.** Untrusted workspaces do not start Copilot sessions, matching
  how profiles treat untrusted workspaces (see `model-picker.md` and
  `model-catalog-discovery.md`). The extension offers Copilot in New Session only
  when the daemon advertises `capabilities.copilotProvider` and the workspace is
  trusted, and refuses a Copilot start after the pick if either check fails. The
  daemon does not check trust: no protocol field carries it, so a daemon-side check
  needs a protocol change.

## 4. History, feed and catalog

**Session location.** Use the shared default `baseDirectory`, so
`session-state/<id>/` sits beside Copilot CLI and VS Code sessions, matching how
SessionPlane shares `~/.claude` and `~/.codex` and allowing the sidebar to list
external Copilot sessions. The spike only used a private `baseDirectory`; the
default root (`~/.copilot/session-state` per the types [T]) is confirmed in the
catalog slice. Consequences:

- External sessions come from `client.listSessions()` / `getSessionMetadata()` [V]:
  `sessionId`, times, `summary`, `context` (cwd, git), `clientName` and
  `lastClientName`. `copilot-catalog.ts` maps cwd from `context.workingDirectory`,
  the title from the first line of `summary` (fallback "Copilot session"; the summary
  already reflects the first prompt), and activity from `modifiedTime`. The runtime
  lists only sessions with history: sessions created but never sent a message (no
  `events.jsonl`) do not appear [V].
- A SessionPlane-created session merges with its catalog entry: the catalog supplies
  title, time and cwd; the created record keeps origin, model and worktree fields.
  Live titles republish from `session.title_changed` on the attached runner.
- Signed-out still lists the local store; the catalog reports `availability`
  (available, signed-out, not-installed, error) and fails only when the runtime is
  unusable, so a missing runtime is distinct from an empty list. Until TASK-160.9's
  second half lands, not-installed is detected through an injected check on the
  development resolver.
- Entries with `isRemote: true` are excluded from listing; SessionPlane cannot drive
  them.
- **Live drivers** (approved outcome of subtask 10; evidence in
  `spikes/copilot-sdk/live-driver/FINDINGS.md`). A runtime holding a session keeps
  `session-state/<id>/inuse.<pid>.lock` and an open `inuse.<pid>.hold`, from creation
  until a clean close; a crashed runtime leaves both behind [V]. The live signal is
  `client.rpc.sessions.checkInUse({ sessionIds })` (experimental): it reports sessions
  held by another live process, excludes the caller's own, ignores stale files from a
  crashed runtime, and accepts many ids per call [V]. It cannot see a second driver
  until that driver's first write, does not name the holder, and needs a running
  runtime. `workspace.yaml`, `clientName`/`lastClientName`, mtimes,
  `.workspace-fork.lock`, `.session-operation-locks/*` and `ide/*.lock` are not live
  signals. Policy:
  - the catalog calls `checkInUse` for listed ids and sets `Session.inUseElsewhere`
    (unset means unknown, `false` means checked and free); the sidebar meta line shows
    "In use elsewhere" without hiding the session [V daemon side; badge unit-tested];
  - opening such a session read-only is allowed;
  - before `sessions.resume` or a send, the daemon re-checks that id; if in use, the
    user confirms that sending from SessionPlane interleaves with the other driver.
    It warns rather than refuses, because the check can be stale in both directions,
    the runtime does not refuse, and a stalled CLI must stay recoverable;
  - the tab re-checks when it regains focus.
- Two runtimes can resume and send to one session at the same time [V]. Both append to
  one `events.jsonl` without corrupting lines, but turns interleave, the `parentId`
  chain forks (each runtime keeps its own tail), and each process appends its own
  `session.shutdown`. The feed reader must not assume a linear chain and must tolerate
  several shutdowns and a late `session.resume`.
- A private store (`<daemon state>/copilot`) is the fallback setting if sharing
  proves unsafe; it hides CLI and VS Code sessions.

**`CopilotFeed` (`packages/daemon/src/copilot-feed.ts`).** This departs from the
codex-parity rule against reading provider storage, for a stated reason: the SDK has
no read-only event query. `getEvents()` needs `resumeSession`, which attaches and
appends `session.resume` [V], and opening the sidebar must not modify a CLI user's
session. `events.jsonl` matches `getEvents()` [V]. Two sources:

- Attached: a `getEvents()` snapshot on attach, then `session.on` for persisted
  event types; deltas stay transient overlays, as for Claude.
- Unattached or external: a read-only, watched tail of `events.jsonl`, parsed against
  the SDK's generated `SessionEvent` union, tolerant of unknown types. `session.idle`,
  deltas, `session.title_changed` and `user_input.requested` are marked `ephemeral: true`
  in `session-events.d.ts` and not persisted [T], so status derives from the last
  persisted events: an `assistant.turn_start` without a later `assistant.turn_end`,
  or a `permission.requested` without `permission.completed`, means active or
  waiting. Without those, an external session shows recent activity (last event
  time), not a definite running or idle state.

Paging slices the event array; load-earlier follows `CodexFeed.loadEarlier` with an
event-index cursor.

**Item adapters (`packages/daemon/src/copilot-items.ts`).**

| Copilot events | ChatItem / component |
| --- | --- |
| `user.message` | user item with attachments |
| `assistant.message` (text, `toolRequests`) | assistant text plus tool-call items |
| `assistant.reasoning` (`content`, `reasoningId`) | thinking item. `getEvents()` lists it after the `assistant.message` it belongs to [V]; snapshots move it ahead of the message with the same `apiCallId` (else the turn's first message). Live events keep arrival order, since the feed only appends or replaces |
| `tool.execution_start/complete` | tool run result; failures carry the error (deny feedback appears here [V]) |
| `bash` tool / `shell` permission | shared Bash presentation (`fullCommandText`, `intention`) |
| write tools / `write` permission | `Edit` (or `Write` for a create) with `structuredPatch` hunks, rendered by `EditCards`/`DiffCard`. The pending `permission.requested` carries `diff`, `fileName` and `fileEdits` with before and after contents; `tool.execution_complete` carries `fileEdits: [{path, kind: create\|edit\|delete}]` and a unified diff in `result.detailedContent` [V for edit]. Edits are recognised by `fileEdits` or a write permission, never by diff-looking text, because `view` results also look like diffs. |
| `assistant.message` `reasoningText` / `reasoningBlocks` | thinking item, the same id as a separate `assistant.reasoning` event so it shows once [V] |
| `permission.requested/completed` | pending: a static `permission-request` transcript line beside the interactive card; resolved: a `system` item with the same id and subtype `copilot-permission-approved`, `-denied` or `-cancelled`. A cancelled permission also fails its uncompleted tool. |
| `session.compaction_*` [T] | compaction boundary |
| `subagent.*` [T] | inline child lane (scoped later) |
| `session.usage_checkpoint`, `assistant.usage` | context accounting, not rendered |
| `system.message`, `session.start/resume/shutdown`, `model.*`, MCP, skills | dropped or folded into a status line |

Adapters keep the raw Copilot event type in item metadata. Fixtures come from the
spike's `events-approve.json`, `events-deny.json` and `events-abort.json`, with
paths scrubbed.

**Catalog (`packages/daemon/src/copilot-catalog.ts`).** Mirrors `codex-catalog.ts`:
`listSessions()` to `Session` (provider `copilot`, `project.rootPath` from
`context`, title from custom name, else `summary`, else first prompt). Availability
is separate, so an empty catalog is distinct from signed-out or missing runtime.
`sessions.ts` adds Copilot to incomplete-provider reporting.

**Titles.** For attached sessions, `session.title_changed` [V] republishes
`session.updated`, as Codex's `thread/name/updated` does. The event is ephemeral [T],
so unattached sessions take their title from `listSessions()` metadata.

**Read state.** `read-state.ts` accepts `provider: 'copilot'`; the unread marker
uses the last persisted event timestamp.

**Search (`packages/daemon/src/copilot-search.ts`).** Scan `events.jsonl` with a
stat-validated cache, as Claude transcript search does. Stable event IDs allow
jumping to the matching item, unlike Codex. Results group under "Copilot".

## 5. Commands and attachments

- **Slash commands.** `commands.list` (`daemon/src/commands.ts`) advertises
  `/compact` (`history.compact`) and `/rename [name]` (`name.set`) for attached idle
  sessions [T]. Copilot-native commands (`session.rpc.commands.list/invoke` [T]) are
  scoped later.
- **Attachments.** Images as `{type: 'blob', data, mimeType}`; text and PDF files on
  disk as `{type: 'file', path}`; editor selection as `{type: 'selection'}` [T, all].
  Until verified, the `server.ts` attachment guards treat Copilot like Codex (images
  only).

## 6. Auth, profiles, status, models

- **Status.** `DaemonStatus.copilot?: CopilotAvailability`, present only while the
  flag is on, with state `available | not-installed | signed-out | error`, a
  `message` saying what to do, and `authType` and `login` when available
  (`packages/protocol/src/types.ts`). `copilot-status.ts` computes it from runtime
  resolution and `client.getAuthStatus()` over a short lease, caching an available
  result for 30 s and a failure for 5 s; `invalidate()` forces a re-probe (for use
  after a download). Signed-out suggests `gh auth login` or `copilot login`. The
  extension shows non-available states as a warning notification beside the Codex
  one [V for available and not-installed; signed-out against a fake client only].
- **Default auth.** Logged-in user: gh CLI, stored Copilot CLI OAuth login, or
  `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN` [V for gh-cli only].
- **Profiles.** Add a `copilot` harness to `provider-presets.ts`, the profile schema
  and `settings-service.ts` (`sessionplane.copilot.defaultModel`, `primaryProfile`,
  `fallbackProfiles`). Profile kinds: GitHub token (SecretStorage, session-level
  `gitHubToken`) and BYOK (session-level `provider: ProviderConfig` [T], OpenAI-
  compatible or Anthropic). Same-agent switching uses `switchProfile`; resume
  re-supplies the token. Copilot is not a fallback target for Claude or Codex.
- **Models.** `listModels()` feeds `models.list` and the per-provider cache; the
  background fetch uses a short-lived pool lease (`model-list-fetch.ts`). Context
  length comes from `capabilities.limits.max_context_window_tokens` (`auto` has
  none). Leave pricing empty, because `ModelPricing` is USD per million and Copilot
  reports AIC units [V]. Policy-disabled models are omitted, because `ModelChoice`
  has no disabled field; showing them disabled needs a protocol change. Switching uses
  `session.setModel`, confirmed by `session.model_change`, and the next turn runs on
  the new model [V]. The runtime also accepts ids outside the catalog, after which no
  turn result arrived, so the picker offers catalog models only. Context usage comes
  from `session.usage_info` (`currentTokens`, `tokenLimit`); its limit is the
  runtime's window for the session (128000 for `claude-haiku-4.5`, 872000 for
  `claude-haiku-5.5`), not the catalog value [V].

## 7. Permissions

**Request normalisation** (`packages/daemon/src/copilot-permissions.ts`). Copilot
kinds in `PermissionRequest` [T; `shell` V]: `shell`, `write`, `read`, `mcp`, `url`,
`memory`, `custom-tool`, `hook`, `extension-management`, `workflow`,
`extension-permission-access`, `extension-env-access`.

| Copilot kind | `RunnerPermissionRequest.toolName` / input |
| --- | --- |
| `shell` | `Bash`, `{command: fullCommandText, description: intention}` |
| `write` | `Edit`/`Write` with path, plus diff if present |
| `read` | `Read` with path |
| `mcp` | `mcp__<server>__<tool>` with arguments |
| `url` | `WebFetch` with url |
| `memory`, `custom-tool`, `hook`, `extension-management`, `workflow`, `extension-permission-access`, `extension-env-access` | Copilot kind or tool name, input passed through, generic card |

`toolUseId` is `toolCallId` when present; with a Claude model it is an
Anthropic-style `toolu_…` id [V]. A kind not in this table (a newer runtime) gets the
generic card. Read-only shell commands (`commands[].readOnly: true`, for example
`echo`) never reach the handler [V].

**Decision results.**

| Situation | Result | Reason |
| --- | --- | --- |
| User allows | `approve-once` [V] | One request. |
| User allows for session | `approve-for-session` with an optional `approval`; for `shell`, `{kind: 'commands', commandIdentifiers}` [V] | Held by the runtime for the session only, and echoed back as `approved-for-session`. It covers command identifiers only: a command that redirects output to a file prompts again [V]. Reaching it over RPC needs a scope on `permissions.respond` (TASK-160.17). |
| User denies | `{kind: 'reject', feedback}` [V] | Feedback reaches the model and appears in the tool result. |
| 10-minute timeout | `{kind: 'reject', feedback: 'timed out'}` | The request was not answered, so it is refused. |
| Runner detach, daemon shutdown | `user-not-available` [T] | No user can answer; distinct from a human refusal. |
| Abort (`interrupt`) | no answer sent; the runtime cancels and emits `permission.completed {kind: 'cancelled'}` [V] | Answering would race the cancel. |
| Pairing timeout (no event arrived) | `no-result` [T] | The runner cannot attribute the request to a card. |

Never send `approve-permanently`, `approve-for-location` or
`approve-read-only-for-session`, since SessionPlane does not write Copilot's
persistent config. `AttributedPermissionResult` [T] labels an answer with who decided;
the runtime counts a label as human authority only from the session's owning
connection. SessionPlane's runner is the owner, so user answers are labelled
`human_response` and automated answers (modes, timeouts) are unlabelled. A future
second-client design cannot confer human authority from a non-owning connection.

**Permission modes** are applied in the handler, because the session has no
permission-mode setting:

| SessionPlane mode | Handler behaviour |
| --- | --- |
| `default` | Prompt for everything. |
| `acceptEdits` | Auto-approve `read` and `write` inside the cwd; prompt for every other kind, including unknown ones. |
| `bypassPermissions` | Approve everything. |
| `plan` | `session.rpc.mode.set('plan')` / `agentMode: 'plan'` [T], plus default prompting. |

Unknown or unlisted kinds always prompt, in every mode except bypass, and are never
auto-approved under `acceptEdits`.

Copilot `autopilot` is not exposed. The runner reports the mode when
`setPermissionMode` is called; mapping `session.mode_changed` [T] to
`onPermissionModeChanged` is not implemented, and plan mode through
`session.rpc.mode.set` is unit-tested only.

## 8. Feature parity

| Feature | Claude | Codex | Copilot |
| --- | --- | --- | --- |
| Create, send, stream text and thinking | yes | yes | supported [V] |
| Resume after the runner stops | yes | yes | supported [V] |
| Permission prompts, allow and deny | yes | yes | supported [V] |
| Allow for session | yes | yes | runner only [V]; RPC scope pending (TASK-160.17) |
| Interrupt and interrupt-and-send | yes | yes | supported [V] |
| Model list and switching | yes | yes | supported [V] |
| Context usage | yes | yes | supported [V] |
| Cost in USD | yes | no | not possible (AIC units, dollar value unconfirmed) |
| List external sessions (CLI, VS Code) | yes | yes | supported [A: shared store] |
| Live titles | yes | yes | supported [V event] |
| Read state, unread | yes | yes | supported |
| Search with jump to item | yes | thread only | supported |
| Image attachments | yes | yes | scoped to TASK-160.17: the composer accepts images for Copilot, but the runner currently drops attachments with a notice |
| Text and PDF file attachments | yes | no | scoped later [T] |
| `/compact`, `/rename` | yes | yes | scoped later [T] |
| Native Copilot slash commands and skills | n/a | no | scoped later |
| Subagents and task tree | yes | yes | scoped later [T] |
| File-history diff viewer | yes | no | not possible (no backups); shared EditCards only |
| Fork from message | yes | no | scoped later (`sessions.fork`, `history.truncate` [T]) |
| Settings-tier inspector | yes | no | not possible (Claude-specific) |
| Ask-user questions | yes | partial (TASK-66) | scoped later [T] |
| Profiles: token, BYOK | yes | yes | supported [T] |
| Quota fallback across profiles | yes | yes | scoped later |
| Runner survives daemon restart | TASK-9.5 | TASK-9.6 | scoped later (TCP/URI) |
| Delete or archive | no | no | scoped later (`deleteSession` [T]) |
| Job-completion delivery | yes | yes | scoped later |

## 9. Open questions and risks

Unverified by the spike: permission holds over 35 s; `session.error` shape and
recoverability; behaviour of
older runtimes lacking `toolCallId`; what the runtime sends as telemetry
independent of the `telemetry` option; stdio on Windows; attachments; per-client or per-session
`gitHubToken` in one runtime; BYOK and other auth routes; `continuePendingWork`;
whether a live-attached second client can answer permissions (blocks restart
survival); idle timeout; the mid-session `model_change` event; plan mode.

Other risks:

- **Distribution.** Decision 1 fixes on-demand download; the risks are bundling,
  Gatekeeper and download size (section 3).
- **Package rename** to `@microsoft/copilot-sdk`: pin versions, isolate the import.
  VS Code's own Copilot already runs its runtime from
  `@microsoft/copilot-sdk-darwin-arm64`, so the rename is under way.
- **Concurrent writers** in the shared store. Handled by the approved live-driver
  policy (section 4). Unverified: a real CLI- or VS Code-driven session creating the
  same `inuse` files (inferred from the shared runtime), whether liveness is a pid
  probe or the held file handle (pid reuse after a crash), the raw `alreadyInUse` flag
  on `sessions.open`, and whether one driver sees the other's concurrent turns.
- **Storage-format coupling.** The read-only `events.jsonl` reader depends on an
  undocumented format. Parse with the SDK's generated types, ignore unknown types,
  check `cliVersion`.
- **Built-in `github-mcp-server`** connects at startup [V] and widens the tool
  surface; decision 3 leaves it on and makes it a setting.
- **Two-provider assumptions in code.** The extension and webview are swept: the
  extension uses exhaustive provider lists (`AGENT_PROVIDERS`, `isAgentProvider` in
  `preferences.ts`, a `sessionProviders` map in `chat-panel.ts`, the context key
  `sessionplane.nonClaudeChat` for menus without Claude-only controls), and the webview
  routes every provider check through a `Record<AgentProvider, ProviderCapabilities>`
  table (`providerCapabilities.ts`). The webview settings views and the session-view
  `SettingsDefaults` type still list Claude and Codex only (profiles subtask). The
  daemon has not been swept: `prepareJobSessionMessage` still maps any non-Codex
  provider to Claude, and other `server.ts` sites need review as later subtasks touch
  them.
- **ACP alternative.** If GitHub deprecates the SDK in favour of ACP, TASK-9.8 is the
  fallback.

## 10. Implementation breakdown (subtasks of TASK-160)

Row N is backlog task TASK-160.(N+2): row 1 is TASK-160.3, row 16 is TASK-160.18.

Each fits one brief of about 40 tool calls. Feature flag: `sessionplane.copilot.enabled`
(default false), forwarded to the daemon as `SESSIONPLANE_COPILOT=1`; the daemon
advertises `capabilities.copilotProvider` only when on.

| # | Subtask | Depends on | Files | Acceptance |
| --- | --- | --- | --- | --- |
| 1 | Protocol, daemon plumbing, SDK wrapper, pool, bundling check | none | `protocol/src/types.ts` (`AgentProvider` adds `'copilot'`), zod enums and capability flag in `daemon/src/server.ts`, `daemon/esbuild.mjs`, new `runners/copilot-sdk.ts`, `copilot-pool.ts` (one stdio client, dev runtime resolution, telemetry off), extension flag setting in `extension/package.json` | With the flag off the provider is rejected and not advertised; with it on the pool starts one runtime and `createSession` plus `getAuthStatus` succeed against a real account; `dist/daemon.mjs` opens a session (koffi, dynamic imports, `import.meta.url` verified); the pool reuses one client for two leases and stops it after the linger; a unit test covers the pool against a fake client. |
| 2 | Runner, minimal feed and items | 1 | `runners/copilot.ts`, `copilot-feed.ts`, `copilot-items.ts` (text only), `server.ts` create/send/attach. Permissions auto-reject with "permissions not yet supported" | `sessions.create {provider: 'copilot'}` starts a session in the cwd; a send streams text and thinking from `assistant.message_delta` and `assistant.reasoning_delta` (verified live) and the completed message renders; status goes running to idle on `session.idle` and stays running between model turns; events with an `agentId` do not change status; a unit test drives `CopilotRunner` against a fake client. |
| 3 | Permissions and interruption | 2 | `runners/copilot.ts`, new `copilot-permissions.ts`, tests | Pairing works in both arrival orders, by `toolCallId` and by FIFO with payload check when it is absent; the pairing and 10-minute timeouts resolve as in section 7; allow, allow-for-session and deny round-trip and deny feedback reaches the model; unknown kinds prompt in every mode but bypass; interrupt with a pending card clears it via `permission.completed` and interrupt-and-send waits for idle. |
| 4 | Item adapters and fixtures | 2 | `copilot-items.ts`, scrubbed spike fixtures, tests | Tool calls, results, Bash and failures map to shared components; write tools render through `EditCards` where a diff exists; permission replay survives reopening; unknown event types are ignored without throwing; the raw event type is kept in item metadata. |
| 5 | Provider generalisation: extension | 2 | `extension/src/chat-panel.ts`, `settings-service.ts`, extension commands and package settings | No `!== 'codex'` site in the extension assumes Claude for Copilot; New Session offers Copilot only with the capability and a trusted workspace; untrusted workspaces start no Copilot session; `sessionplane.copilot.*` settings read and write through `settings-service.ts`; existing Claude and Codex tests still pass. |
| 6 | Provider generalisation: webview | 2 | `webview/src/provider.tsx`, `App.tsx`, `ComposerToolbar.tsx`, `sidebar/model.ts`, settings views | No `useIsCodex`-style site treats "not Codex" as Claude; Claude-only controls are hidden or explained for Copilot; the sidebar groups Copilot sessions under "Copilot"; webview model tests cover the provider capability gating. |
| 7 | Status, auth, runtime resolution and download | 1, 5 | protocol `CopilotAvailability`, `copilot-status.ts`, `copilot-pool.ts` resolution, extension status UI and download command | `daemon.status.copilot` distinguishes not-installed, signed-out, error, available; the runtime path setting and downloaded runtime are honoured in that order; the download verifies sha256 and refuses on mismatch; Gatekeeper quarantine is cleared or documented on macOS; a signed-out state is shown, not an empty catalog. |
| 8 | Models and context | 3 | `model-list-fetch.ts`, `model-list-store.ts`, `model-shortlist-store.ts`, `runners/copilot.ts` | `models.list` returns `listModels()` with context length and no USD pricing; the background fetch uses a short-lived lease; the picker switches model mid-session; context usage updates each turn. |
| 9 | Profiles and MCP setting | 7, 8 | `protocol/src/provider-presets.ts`, `daemon/src/provider-profile.ts`, `copilot-pool.ts`, `runners/copilot.ts`, `settings-service.ts`, `extension/package.json` | A token profile runs under that identity (verified via `getAuthStatus` or quota); two sessions with different profiles run concurrently without credential bleed; a BYOK profile reaches its endpoint; `sessionplane.copilot.githubMcpServer=false` starts a session without the GitHub MCP server; idle-only switching works through `switchProfile`. |
| 10 | Live-driver investigation (approval gate) | 1 | spike under `spikes/copilot-sdk/` only, findings in this design | Documents what the CLI writes while a session is active (lock or pid files, `getSessionMetadata` and RPC fields); states whether a live signal exists; proposes refuse or warn; the user approves before subtasks 11 to 13 start. |
| 11 | Catalog | 4, 10 | new `copilot-catalog.ts`, `sessions.ts`, `read-state.ts`, `server.ts` list wiring | CLI- and SDK-created sessions appear with cwd grouping and titles; `isRemote` sessions are excluded; signed-out or missing runtime is distinct from an empty catalog; unread and live titles work. |
| 12 | JSONL feed and paging | 4, 11 | `copilot-feed.ts` jsonl reader and paging | Opening an unattached session leaves its directory byte-identical; history pages with an event-index cursor; status of an unattached session derives from persisted events as in section 4; unknown event types are tolerated. |
| 13 | Resume | 11, 12 | `runners/copilot.ts`, `server.ts` resume | `sessions.resume` reattaches with the same model and continues; resume and send re-check `sessions.checkInUse` and ask for confirmation when another process holds the session (section 4); the `session.resume` event does not break the feed. |
| 14 | Lifecycle and recoverable errors | 3, 13 | `runners/copilot.ts`, `idle-release.ts` wiring, `server.ts` detach paths, shutdown | `session.error` keeps the runner attached and the next send clears it; a runtime crash detaches and sends `user-not-available` for parked permissions; IdleRelease stops after the grace period and the next send resumes; shutdown leaves no runtime processes. |
| 15 | Commands, attachments, search | 13 | `commands.ts`, `server.ts` attachment guards, new `copilot-search.ts`, webview composer gating | `/compact` and `/rename` work on attached idle sessions; images arrive as blobs and file attachments behave as verified or stay hidden; search hits jump to the matching item. |
| 16 | Acceptance and docs | all | `docs/copilot-acceptance.md`, this design, `_memory/basicTruths/systemArchitecture.md` | A manual Extension Host checklist passes against a real account; the parity table matches what shipped; basic truths describe the Copilot runner, pool, feed and status; the flag default is decided. |

**Integration branch.** All Copilot code accumulates on the long-running branch
`task-160-integration` (worktree `.claude/worktrees/task-160-integration`), which merges
into `main` once, after every subtask is complete. Each subtask runs on its own
worktree branch started from the tip of `task-160-integration` (agent worktrees default
to `origin/main`, so a brief must have the agent move onto the integration tip first),
and merges back into `task-160-integration` after review. Merge `main` into the
integration branch periodically to limit drift. Design and memory edits stay on
`main`. `systemArchitecture.md` describes Copilot only once the integration branch
reaches `main`; until then this design carries the delivered facts.

**Parallel and sequencing notes.** After subtask 1, subtask 10 runs alongside 2. After
2, subtasks 3, 4, 5 and 6 run in parallel (they touch `runners/copilot.ts`,
`copilot-items.ts`, extension files and webview files respectively). Chains that must
stay sequential: `server.ts` is edited by 1, 2, 11, 13, 14, 15 in that order;
`runners/copilot.ts` by 2, 3, 8, 9, 13, 14; `copilot-pool.ts` by 1, 7, 9;
`copilot-items.ts` by 2, 4; `copilot-feed.ts` by 2, 12; `settings-service.ts` by 5, 9.
Subtasks 7 and 8 can run in parallel once their dependencies finish (7 needs 5, 8
needs 3). Subtask 11 needs the user's approval of 10's outcome.

Scoped later as separate tasks: runtime survival across daemon restarts over
TCP/URI (sibling of TASK-9.6; needs the second-client permission test first),
subagent lanes and task tree, ask-user and elicitation, fork and truncate, native
Copilot commands and skills, quota fallback, delete and archive, job-completion
delivery.

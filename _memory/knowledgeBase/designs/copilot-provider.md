# Copilot provider

Status: proposed, awaiting approval (TASK-160.2). Evidence: the TASK-160.1 spike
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
| `start({fresh})` | `client.createSession({ sessionId, model, workingDirectory: cwd, streaming: true, onPermissionRequest, onUserInputRequest })` [V] | SessionPlane chooses the ID, so no placeholder-key remap as Codex needs. |
| `start` (resume) | `client.resumeSession(id, sameConfig)` [V] | Handler and model re-supplied [V]. `suppressResumeEvent` only if the `session.resume` line is noisy. `continuePendingWork` off until tested. |
| `send(text, attachments)` | `session.send({ prompt, attachments })` | Attachment shapes in section 5 [T]; `mode: 'enqueue'` default [T]. |
| `interrupt` | `session.abort()` | Cancels pending permissions; `session.idle {aborted: true}` within about 10 ms [V]. |
| `sendsAfterInterruptAck` | `false` | Interrupt-and-send waits for `session.idle`, like Codex; about 10 ms in the spike. |
| `turnActive` | true from `assistant.turn_start` to `session.idle` | `session.idle`, not `assistant.idle`, because one prompt spans several model turns [V]. |
| `setModel` / `onModelChanged` | `session.setModel()` [V]; `session.start.selectedModel` [V]; `session.model_change` [T] | |
| `listModels` | `client.listModels()` [V] | Pricing units in section 6. |
| `getContextUsage` / `onContextUsage` | `session.usage_info {tokenLimit, currentTokens}` [V] | |
| `onCostUsd` | not emitted | Prices are AIC units [V] with unconfirmed dollar value; no invented dollar figure. |
| `onDelta` | `assistant.streaming_delta` to text, `assistant.reasoning_delta` to thinking [V] | Payload field names not recorded; slice 1 reads them from `session-events.d.ts`. |
| `compact` / `rename` | `session.rpc.history.compact()` / `session.rpc.name.set()` [T] | Scoped later (section 5). |
| `tasks` / `stopTask` | `subagent.*` events [T] | Scoped later; tasks report an empty list. |
| `stop` | `session.disconnect()`, then release the pool lease | Session stays on disk [V]. |

**Status mapping.** `assistant.turn_start` to running [V]; `permission.requested`
to needs-input and `permission.completed` back to running [V]; `session.idle` to
idle [V]. `session.error` [T] to error with `recoverable: true` while the client
connection is alive, applying TASK-119's rule from the start. Runtime exit or
JSON-RPC transport close is error without the flag, and the daemon detaches the
runner. `session.warning` and `session.info` [T] go to `onNotice`. Confirm the
`session.error` payload shape in slice 1.

**Permission parking.** The handler receives `(request, { sessionId })` with
`request.toolCallId` and no `requestId`; the `permission.requested` event carries
both and fires at the same moment [V]. The runner:

1. Parks the handler promise under `toolCallId`.
2. Pairs it with the `permission.requested` event of the same `toolCallId`, in
   either arrival order.
3. Uses the event's `requestId` as SessionPlane's `requestId` and emits
   `onPermissionRequest`.
4. Falls back to FIFO pairing for kinds that might lack a `toolCallId` (`hook`,
   `url`) [A].
5. Rejects with `{kind: 'reject', feedback: 'timed out'}` after 10 minutes, matching
   the Claude policy so a headless daemon never hangs. Holds past 35 s are
   unverified (section 9).
6. Treats `permission.completed {kind: 'cancelled'}` as resolution and emits
   `onPermissionResolved`.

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
  bundles the daemon with esbuild (`packages/extension/esbuild.mjs`), so the SDK's
  platform-package lookup will not resolve from `dist/daemon.mjs` [A]. Resolve the
  runtime path explicitly and pass it to `forStdio({ path })`, in order:
  1. the `sessionplane.copilot.runtimePath` setting;
  2. a runtime downloaded on demand into extension global storage, pinned by version
     and sha256 from the platform package's npm tarball;
  3. a development fallback via `require.resolve` from `packages/daemon/node_modules`.

  The alternative is per-platform VSIXs (`vsce --target`) each carrying the binary.
  Whether an installed `copilot` CLI can stand in for `copilot-runtime` is unknown.

## 4. History, feed and catalog

**Session location.** Use the shared default `baseDirectory`, so
`session-state/<id>/` sits beside Copilot CLI and VS Code sessions, matching how
SessionPlane shares `~/.claude` and `~/.codex` and allowing the sidebar to list
external Copilot sessions. The spike only used a private `baseDirectory`; the
default root (`~/.copilot/session-state` per the types [T]) is confirmed in the
catalog slice. Consequences:

- External sessions come from `client.listSessions()` / `getSessionMetadata()` [T]:
  `sessionId`, times, `summary`, `context` (cwd, git) and `clientName`.
- Two runtimes can resume one persisted session with no live coupling [V], so two
  drivers could write one `events.jsonl`. Apply the one-live-driver rule: refuse
  `sessions.resume` while another process appears active. No lock signal is known
  (section 9); until one is found, resume warns when `modifiedTime` is under 60 s
  old [A].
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
  the SDK's generated `SessionEvent` union, tolerant of unknown types.

Paging slices the event array; load-earlier follows `CodexFeed.loadEarlier` with an
event-index cursor.

**Item adapters (`packages/daemon/src/copilot-items.ts`).**

| Copilot events | ChatItem / component |
| --- | --- |
| `user.message` | user item with attachments |
| `assistant.message` (text, `toolRequests`) | assistant text plus tool-call items |
| `tool.execution_start/complete` | tool run result; failures carry the error (deny feedback appears here [V]) |
| `bash` tool / `shell` permission | shared Bash presentation (`fullCommandText`, `intention`) |
| write tools / `write` permission | `EditCards`/`DiffCard` via `ToolFileView` where the payload has a diff or contents [A] |
| `permission.requested/completed` | permission replay state |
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

**Titles.** `session.title_changed` [V] republishes `session.updated`, as Codex's
`thread/name/updated` does.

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

- **Status.** `DaemonStatus.copilot?: CopilotAvailability` with state `available |
  not-installed | signed-out | error`, plus `authType` and `login`
  (`packages/protocol/src/types.ts`), from runtime resolution and
  `client.getAuthStatus()` (spike saw `{isAuthenticated: true, authType: 'gh-cli'}`
  [V]). `not-installed` means the runtime is not resolved or downloaded; `error`
  carries the message.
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
  length comes from model capabilities. Leave pricing empty, because `ModelPricing`
  is USD per million and Copilot reports AIC units [V]. Policy-disabled models show
  as disabled, not hidden [A].

## 7. Permissions

**Request normalisation** (`packages/daemon/src/copilot-permissions.ts`). Copilot
kinds: `shell`, `write`, `read`, `mcp`, `url`, `memory`, `custom-tool`, `hook`
[T; `shell` V].

| Copilot kind | `RunnerPermissionRequest.toolName` / input |
| --- | --- |
| `shell` | `Bash`, `{command: fullCommandText, description: intention}` |
| `write` | `Edit`/`Write` with path, plus diff if present |
| `read` | `Read` with path |
| `mcp` | `mcp__<server>__<tool>` with arguments |
| `url` | `WebFetch` with url |
| `memory`, `custom-tool`, `hook` | Copilot kind or tool name, input passed through, generic card |

`toolUseId` is `toolCallId`.

**Decisions.** Allow to `approve-once` [V]; allow for session to
`approve-for-session` [T]; deny to `{kind: 'reject', feedback}` [V]; timeout to
reject. Never send `approve-permanently` or `approve-for-location`, since
SessionPlane does not write Copilot's persistent config.

**Permission modes** are applied in the handler, because the session has no
permission-mode setting:

| SessionPlane mode | Handler behaviour |
| --- | --- |
| `default` | Prompt for everything. |
| `acceptEdits` | Auto-approve `read` and `write` inside the cwd; prompt for the rest. |
| `bypassPermissions` | Approve everything. |
| `plan` | `session.rpc.mode.set('plan')` / `agentMode: 'plan'` [T], plus default prompting. |

Copilot `autopilot` is not exposed. `session.mode_changed` [T] drives
`onPermissionModeChanged`.

## 8. Feature parity

| Feature | Claude | Codex | Copilot |
| --- | --- | --- | --- |
| Create, send, stream text and thinking | yes | yes | supported [V] |
| Resume after the runner stops | yes | yes | supported [V] |
| Permission prompts, allow and deny | yes | yes | supported [V] |
| Allow for session | yes | yes | supported [T] |
| Interrupt and interrupt-and-send | yes | yes | supported [V] |
| Model list and switching | yes | yes | supported [V] |
| Context usage | yes | yes | supported [V] |
| Cost in USD | yes | no | not possible (AIC units, dollar value unconfirmed) |
| List external sessions (CLI, VS Code) | yes | yes | supported [A: shared store] |
| Live titles | yes | yes | supported [V event] |
| Read state, unread | yes | yes | supported |
| Search with jump to item | yes | thread only | supported |
| Image attachments | yes | yes | supported [T] |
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
recoverability; delta payload field names; attachments; per-client or per-session
`gitHubToken` in one runtime; BYOK and other auth routes; `continuePendingWork`;
whether a live-attached second client can answer permissions (blocks restart
survival); idle timeout; the mid-session `model_change` event; plan mode.

Other risks:

- **Distribution size.** About 184 MB per platform; on-demand download versus
  per-platform VSIX is a user decision.
- **Package rename** to `@microsoft/copilot-sdk`: pin versions, isolate the import.
- **Concurrent writers** in the shared store with no known lock. Find what the CLI
  writes while active (`workspace.yaml`, lock files, the runtime's `sessions.open`).
- **Storage-format coupling.** The read-only `events.jsonl` reader depends on an
  undocumented format. Parse with the SDK's generated types, ignore unknown types,
  check `cliVersion`.
- **Built-in `github-mcp-server`** connects at startup [V] and widens the tool
  surface; decide whether to disable it by default (`excludedTools` or MCP config [T]).
- **Two-provider assumptions in code.** Many sites treat "not Codex" as Claude
  (for example `chat-panel.ts` `codexSessions`, `useIsCodex`). Non-test comparisons
  against `'codex'`: protocol 4 in 2 files, daemon 44 in 13 (`server.ts` 26),
  extension 19 in 3 (`settings-service.ts` 14), webview 17 in 7 (`App.tsx` 6).
  Explicit `=== 'claude'`: protocol 1, daemon 13, extension 6, webview 5. Each needs
  review; every `else` branch is a latent bug for a third provider.
- **ACP alternative.** If GitHub deprecates the SDK in favour of ACP, TASK-9.8 is the
  fallback.

## 10. Implementation breakdown (proposed subtasks of TASK-160)

Each fits one brief of about 40 tool calls. Feature flag: `sessionplane.copilot.enabled`
(default false), forwarded to the daemon as `SESSIONPLANE_COPILOT=1`; the daemon
advertises `capabilities.copilotProvider` only when on.

| Subtask | Depends on | Files | Acceptance |
| --- | --- | --- | --- |
| 1. Minimal end-to-end slice behind the flag | none | `protocol/src/types.ts` (`AgentProvider` adds `'copilot'`), zod enums in `daemon/src/server.ts`, new `runners/copilot-sdk.ts`, `copilot.ts`, `copilot-pool.ts` (one stdio client, dev runtime resolution), minimal `copilot-feed.ts` and `copilot-items.ts` (text only), `server.ts` create/send/attach, extension setting, `chat-panel.ts` provider map. Permissions auto-reject with "permissions not yet supported". | With the flag on, `sessions.create {provider: 'copilot'}` starts a session in the cwd; a send streams deltas and the completed message renders; status goes running to idle on `session.idle`; with the flag off the provider is rejected and not offered; a unit test drives `CopilotRunner` against a fake SDK client. |
| 2. Permissions and interruption | 1 | `runners/copilot.ts`, new `copilot-permissions.ts`, tests | Pairing works in either order with FIFO fallback; allow, allow-for-session and deny round-trip and deny feedback reaches the model; interrupt with a pending card clears it via `permission.resolved` and interrupt-and-send waits for idle; the four modes behave as in section 7; the 10-minute timeout rejects. |
| 3. Item adapters and fixtures | 1 | `copilot-items.ts`, scrubbed spike fixtures, tests | Tool calls, results, Bash and failures map to shared components; write tools render through `EditCards` where possible; permission replay survives reopening; unknown events are ignored without throwing. |
| 4. Catalog, read-only history, resume | 3 | new `copilot-catalog.ts`, `copilot-feed.ts` jsonl reader and paging, `sessions.ts`, `read-state.ts`, `server.ts` resume | CLI- and SDK-created sessions appear with cwd grouping and titles; opening an unattached session leaves its directory byte-identical; `sessions.resume` reattaches with the same model and continues; unread and live titles work; resume warns or refuses on recent external activity. |
| 5. Status, auth, runtime resolution | 1 | protocol `CopilotAvailability`, `copilot-status.ts`, `copilot-pool.ts` resolution, extension status UI and download command | `daemon.status.copilot` distinguishes not-installed, signed-out, error, available; a signed-out catalog shows that state; the runtime path setting and downloaded runtime are honoured; the download verifies its checksum. |
| 6. Models and context | 1 | `model-list-fetch.ts`, `model-list-store.ts`, `model-shortlist-store.ts`, `runners/copilot.ts` | `models.list` returns `listModels()` with context length and no USD pricing; background fetch uses a short-lived lease; the picker switches model mid-session; context usage updates each turn. |
| 7. Provider generalisation in extension and webview | 1 (parallel) | `extension/src/chat-panel.ts`, `settings-service.ts`, `webview/src/provider.tsx`, `App.tsx`, `ComposerToolbar.tsx`, `sidebar/model.ts`, settings views | No `!== 'codex'` site assumes Claude for Copilot, using provider capabilities instead; Claude-only controls are hidden or explained; New Session offers Copilot only with the capability; search groups under "Copilot". |
| 8. Profiles (token and BYOK) | 5 | `protocol/src/provider-presets.ts`, `daemon/src/provider-profile.ts`, `copilot-pool.ts`, `settings-service.ts`, `extension/package.json` | A token profile runs under that identity (verified via `getAuthStatus` or quota); two sessions with different profiles run concurrently without credential bleed; a BYOK profile reaches its endpoint; idle-only switching works through `switchProfile`. |
| 9. Lifecycle and recoverable errors | 2 | `runners/copilot.ts`, `idle-release.ts` wiring, `server.ts` detach paths, shutdown | `session.error` keeps the runner attached and the next send clears it; a runtime crash detaches and drops permissions; IdleRelease stops after the grace period and the next send resumes; shutdown leaves no runtime processes. |
| 10. Commands, attachments, search | 4 | `commands.ts`, `server.ts` attachment guards, new `copilot-search.ts`, webview composer gating | `/compact` and `/rename` work on attached idle sessions; images arrive as blobs and file attachments behave as verified or stay hidden; search hits jump to the matching item. |
| 11. Acceptance and docs | all | `docs/copilot-acceptance.md`, this design, `_memory/basicTruths/systemArchitecture.md` | A manual Extension Host checklist passes against a real account; the parity table matches what shipped; basic truths describe the Copilot runner, pool, feed and status; the flag default is decided. |

Scoped later as separate tasks: runtime survival across daemon restarts over
TCP/URI (sibling of TASK-9.6; needs the second-client permission test first),
subagent lanes and task tree, ask-user and elicitation, fork and truncate, native
Copilot commands and skills, quota fallback, delete and archive, job-completion
delivery.

# Copilot inference for Claude sessions

Status: approved 2026-12-03 (TASK-159.1). The proxy core (TASK-159.3) and the daemon
side of the transport (TASK-159.6) are built on `feature/task-159-copilot-inference`, and the extension side (TASK-159.4: preset,
settings, risk notice, sign-in, slot-model settings, user documentation) is merged into that
feature branch. A live Claude session has completed a turn
with tool use through the whole path, including one in a real VS Code with the VS Code
GitHub sign-in (TASK-159.4). Nothing is on main. Parent task
TASK-159; implementation subtasks TASK-159.3 to 159.6 (section 9).
TASK-159.2's probe results are folded in.

A Claude session keeps the Claude Agent SDK harness, the `claude` binary and the
Claude transcript format. Only inference moves: the SDK talks to a daemon-owned
loopback proxy, and the proxy forwards to GitHub Copilot's API (CAPI) Messages
endpoint with the user's GitHub OAuth token, so the turn is billed to the user's
Copilot plan. No Anthropic credential is needed.

Evidence: the 2026-12-01 probe, the TASK-159.2 CAPI probe (`spikes/copilot-capi/`,
individual plan, Haiku 4.5 and 5.5 only) and the VS Code agent host source at commit
`b7d728f0b7a26ae9d9a749481e2b1b8ab64a60d5`, all summarised in
[GitHub Copilot facts](../reference/github-copilot.md). Markers: **[V]** observed
by a probe; **[R]** read in VS Code's MIT agent host source, not run by us;
**[A]** design assumption, to be confirmed during implementation. A [V] result holds
for the models and plan probed; Sonnet, Opus, Fable and business or enterprise plans
are untested.

## Relationship to the Copilot provider (TASK-160)

The [Copilot provider](copilot-provider.md) hosts GitHub's own Copilot agent
runtime as a third agent next to Claude and Codex. Its runtime makes its own CAPI
calls, uses its own tools and writes its own `events.jsonl` store. This design is
separate: the agent stays Claude, and Copilot supplies only the model endpoint.
A user can use either feature without the other.

| Concern | Copilot provider (TASK-160) | This design (TASK-159) |
| --- | --- | --- |
| Agent harness | Copilot runtime | Claude Agent SDK |
| Who calls CAPI | the Copilot runtime | the daemon's proxy |
| CAPI status | through a documented SDK | undocumented endpoint, opt-in at the user's risk |
| GitHub token | runtime's logged-in user (gh CLI) or a session-level `gitHubToken` | daemon memory, from VS Code sign-in or gh CLI (section 3) |
| Feature switch | `sessionplane.copilot.enabled` | `sessionplane.copilotInference.enabled` (section 6) |

Shared decisions:

- **Units.** Both report Copilot cost in GitHub AI credits. GitHub's published
  pricing values one credit at $0.01 and 1e9 nano-AIU at one credit [V], so a
  credit price per million tokens converts exactly to the USD `ModelPricing` field.
  TASK-159.5 fills `ModelPricing` that way from `/models` `billing.token_prices` and
  shows credits beside it. TASK-160.10
  left `ModelPricing` empty before the rate was confirmed; that choice can now be
  revisited.
- **Status vocabulary.** Availability uses the same states as TASK-160's
  `CopilotAvailability` (`available`, `signed-out`, `error`, plus `no-copilot` for an
  account without a Copilot plan). TASK-160's type is only on `task-160-integration`;
  whichever branch reaches `main` second adopts the other's type instead of
  keeping two.
- **GitHub credential holder.** The daemon module that holds the GitHub token in
  memory (section 3) is generic. TASK-160.11 can hand its token to the Copilot pool
  as the session-level `gitHubToken`, so one sign-in serves both features. That
  adoption is TASK-160's decision; this design does not depend on TASK-160 merging.
- **No first-party identity.** TASK-160 runs GitHub's runtime, which identifies
  itself. This design writes its own requests and identifies as SessionPlane
  (section 5).

## 1. Shape

```
claude binary (SDK child)
  ANTHROPIC_BASE_URL=http://127.0.0.1:<port>
  ANTHROPIC_AUTH_TOKEN=<per-session credential>
        |
        v  HTTP, loopback only
daemon: CopilotInferenceProxy  --- GitHubCredentialHolder (token in memory)
        |                      --- CapiClient (endpoint discovery, catalog, headers)
        v  HTTPS, Authorization: Bearer <GitHub token>
{endpoints.api}/v1/messages   (for example https://api.individual.githubcopilot.com)
```

New daemon modules (names proposed): `copilot-inference/proxy.ts` (listener, routes,
per-session credentials, SSE relay), `copilot-inference/capi-client.ts` (discovery,
catalog, outbound headers, error mapping), `github-credentials.ts` (token holder and
gh CLI reader). `provider-profile.ts` gains one branch for the Copilot transport.

## 2. Loopback proxy

### Listener

- One HTTP listener per daemon, bound to `127.0.0.1` on an OS-assigned port, started
  on the first Copilot session launch and closed a short linger after the last
  Copilot runner stops. The port is never written to disk or published in
  `daemon.json`.
- Requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`, or that
  carry an `Origin` header, are rejected with 403 before authentication. A
  browser page cannot reach the proxy without both the port and a credential, and
  the checks also stop DNS-rebinding requests.

### Authentication between SDK and proxy

- Each runner launch on the Copilot transport gets its own credential: 32 random
  bytes from `crypto.randomBytes`, base64url. The proxy keeps a map from
  credential to session ID and compares with `crypto.timingSafeEqual`. The SDK
  child receives it as `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY` is set to the
  empty string, as `provider-profile.ts` already does for bearer profiles.
- The credential is revoked when the runner stops or is replaced (quota fallback,
  `profiles.set`, restart, idle release). A replacement runner gets a fresh one.
- This differs from VS Code, which issues one nonce per host start and appends the
  session ID (`<nonce>.<sessionId>`) [R]. A per-session random value means one
  session's child cannot spend under another session's name, and the session ID
  needed for usage attribution comes from the map instead of from the caller.
- The credential is the only thing the SDK child learns. It is worthless off this
  machine and after the runner stops.

### Routes

| Route | Behaviour |
| --- | --- |
| `POST /v1/messages` | Forward to `{api}/v1/messages` (below). |
| `GET /v1/models` | Return the Messages-capable, policy-enabled Claude models from the CAPI catalog in Anthropic list format (`data[]` of `{type: "model", id, display_name}`, `has_more: false`), with IDs in SDK form. |
| `POST /v1/messages/count_tokens` | Answered locally with 501; see count_tokens below. |
| anything else | 404 with an Anthropic error envelope (`not_found_error`). |

### Implementation (TASK-159.3)

`packages/daemon/src/copilot-proxy.ts` exports `createCopilotProxy({ upstream,
userAgent, headerTimeoutMs?, log? })`. The upstream is an injected
`CopilotUpstream { getBaseUrl(); getToken() }`, each sync or async, which TASK-159.6
supplies from discovery and the credential holder. The returned `CopilotProxy` has
`start()` (resolves the port; concurrent calls share one listen), `stop()` (clears
all credentials), `baseUrl()`, `issueCredential(sessionId)`,
`revokeCredential(credential)`, `revokeSession(sessionId)` and `getUsage(sessionId)`.
The caller owns the listener lifecycle (start on first Copilot launch, linger close)
and credential issue and revocation at runner start and stop. Usage survives
credential revocation and is keyed by session.

The upstream request goes through `node:http`/`node:https`, so it carries exactly the
allowlisted SDK headers (`anthropic-version`, `anthropic-beta`, `content-type`,
`accept`, each only if the SDK sent it) plus `authorization`, `X-GitHub-Api-Version`,
`X-Request-Id`, the SessionPlane `user-agent` and `accept-encoding: identity`, and the
transport headers `host`, `connection` and `content-length`. `fetch` was rejected
because it always adds `sec-fetch-mode` and other default headers.

Behaviour beyond the sections below: the credential is read from
`Authorization: Bearer` only; upstream redirects are refused with 502; the query
string is forwarded; `retry-after` and request-id headers are passed back; error
envelopes carry CAPI's `code` both in the message and as an `error.code` field;
plain-text error bodies are stripped of HTML and tokens and truncated to
`MAX_ERROR_TEXT_LENGTH`; input and cache tokens come from `message_start` and output
and `copilot_usage` from the last `message_delta`; the synthetic stream error frame is
sent only when neither `message_stop` nor an upstream error frame was seen. A stream
that ends without `message_stop` still adds its usage to the session totals, because
Copilot bills for the tokens it produced.

### Implementation (TASK-159.6 increment A)

`packages/daemon/src/copilot-credential.ts` holds `GitHubCredentialHolder` (in-memory
token and login, change listeners, `setFreshTokenRequester` and `requestFresh`, which
coalesces concurrent calls and times out after `FRESH_TOKEN_TIMEOUT_MS`) and
`readGhToken`, which runs `gh auth token --hostname github.com` through `execFile` and
maps failures to `gh-missing`, `gh-not-logged-in`, `gh-timeout` or `gh-failed`. The gh
refresh on a 401 works by registering a requester that re-runs gh.

`packages/daemon/src/copilot-capi.ts` holds `CopilotApiClient` (`getBaseUrl`,
`getCatalog`, `upstream()`, `invalidate`, `dispose`). Discovery and the catalog share
one cache entry per token hash. Invalidation from a response drops only the entry for
the token that got it. A token change during discovery retries once with the current
token. A non-https `endpoints.api` is refused. Errors are `CopilotApiError` with kind
`signed-out` (discovery 401), `no-copilot` (403 or 404) or `unavailable`.
`getCatalog()` returns every Claude model whose `supported_endpoints` includes
`/v1/messages`, typed `CapiModel { id, displayName, policyState, enabled }`; these
fields were checked against the real model list.

`CopilotUpstream` gained `onUnauthorized(rejectedToken)` and `onForbidden(rejectedToken)`.
On a 401 the proxy retries once if `onUnauthorized` returns a different token, and
otherwise answers `401 authentication_error` with `SIGN_IN_REQUIRED_MESSAGE`. Any final
403 calls `onForbidden` and is passed through.

### Implementation (TASK-159.6 increment B)

The feature flag is `SESSIONPLANE_COPILOT_INFERENCE=1` (`COPILOT_INFERENCE_ENV`). With it
off, no service exists, the capability is not advertised, `copilotInference.setCredential`
returns MethodNotFound naming the variable, and status reports `disabled`.

`CopilotInferenceService` (`packages/daemon/src/copilot-inference.ts`) owns one
`GitHubCredentialHolder` and one `CopilotApiClient` and is reachable as
`DaemonServer.copilotInference`.

- `copilotInference.setCredential { source: 'vscode' | 'gh', token?, login?, clear? }`
  returns `{ status }`. With `vscode`, `token` sets the credential and `clear: true`
  removes it and its fresh-token requester, which stops `credentialNeeded`. With `gh`,
  the daemon runs `readGhToken` itself; `gh-missing` and `gh-not-logged-in` clear the
  holder and return AuthRequired, while `gh-timeout` and `gh-failed` keep the existing
  token. Every gh failure returns AuthRequired with `data.ghFailure` set to the
  `GhTokenError` code (`CopilotCredentialErrorData` in the protocol package). Token and
  login are trimmed and refused (InvalidParams) when empty, longer than
  `COPILOT_CREDENTIAL_MAX_LENGTH`, or containing whitespace or control characters. A
  generation counter drops a gh read that finishes after a newer call.
- `copilotInference.credentialNeeded` (no params) goes to every connection when the
  `vscode` source needs a fresh token.
- `DaemonCapabilities.copilotInference = { rpcVersion: 1 }` while the flag is on.
- `DaemonStatus.copilotInference = { state, source?, login?, message? }`, with
  `CopilotInferenceState` = `disabled`, `signed-out`, `no-copilot`, `unavailable`,
  `checking`, `available`. `status()` is synchronous: with a token and no cached probe it
  returns `checking` and probes in the background, broadcasting `daemon.status` once
  when the state changes. Failed probes are reused for `AVAILABILITY_FAILURE_TTL_MS`
  (30 s).
- These names differ from TASK-160's availability type (no `error` or `not-installed`;
  adds `disabled`, `unavailable`, `checking`). The two must be merged when both reach
  main.

### Implementation (TASK-159.6 increment C)

`ProviderProfile` gains `transport?: 'copilot-proxy'` (`COPILOT_PROXY_TRANSPORT`) and
`slotModels?: { opus?, sonnet?, haiku?, smallFast? }`. `validateProfile` drops the
base-URL requirement for this transport, requires the claude harness only, and rejects
unknown transports.

`CopilotTransport` (`packages/daemon/src/copilot-transport.ts`) owns the shared proxy.
`prepareCopilotLaunch` in `server.ts` runs in create, resume, `profiles.set` and
`replaceRunner` before any runner starts or an old runner stops, and refuses with
InvalidParams (flag off), AuthRequired (no token, signed-out, no-copilot) or
InternalError (Copilot API unreachable). `issue(sessionId)` starts the proxy if needed
and revokes any earlier credential for the session; the credential is released on every
detaching runner status (exit or unrecoverable error), stop, idle release, replace, a
failed launch and daemon close, and the proxy closes `COPILOT_PROXY_LINGER_MS` (60 s)
after the last release. Resume is serialized per session.

`resolveProfile` for the transport ignores stored secrets and the ambient key
(`credentialSource: 'none'`), and sets, after user env, `ANTHROPIC_BASE_URL`,
`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY=''` and the `ANTHROPIC_DEFAULT_*_MODEL` and
`ANTHROPIC_SMALL_FAST_MODEL` variables. Each slot uses the stored slot model, else the
first enabled catalog model of that family in catalog order, with dots replaced by
dashes. The family is the first token after `claude` that equals `opus`, `sonnet` or
`haiku`.

`GET /v1/models` on the proxy returns `{ data: [{ type: 'model', id, display_name,
created_at }], has_more: false, first_id, last_id }` with enabled models only. Claude
Code did not call it during a live turn.

Quota fallback ignores the chain when the primary profile uses the transport and drops
Copilot entries from fallback lists, logging both.

A live turn with tool use completed through the built daemon. That turn also produced
33 `count_tokens` requests next to 3 `messages` requests; the proxy now answers
count_tokens locally (see count_tokens below, TASK-159.7).

### Implementation (TASK-159.4, extension)

`COPILOT_INFERENCE_PRESET` (protocol package) is in `PROVIDER_PRESETS`; its shipped catalog
holds only Haiku 4.5; the live catalog comes from the discovery adapter (TASK-159.5). `activePresets` in the extension offers
it only when `sessionplane.copilotInference.enabled` is on and the workspace is trusted;
otherwise it is absent from the picker, and resuming a session bound to it reports the
disabled or untrusted repair message (`missingCopilotProfileRepair`) instead of a missing
profile. `extension/src/copilot-inference.ts`
holds `CopilotInferenceService`: before create, resume and profile switch it checks the gates,
shows the risk notice (version `RISK_NOTICE_VERSION` in `globalState`), obtains the GitHub
session or asks the daemon to run gh, pushes it with `copilotInference.setCredential`, waits
out a `checking` status and maps the daemon state to a repair message. Resume never prompts:
it needs a prior acceptance and a silent session. The token is pushed again silently on
`onDidChangeSessions`, daemon connect, `credentialNeeded` and a setting change, but only
after the notice is accepted. Deviations: the daemon flag is applied at daemon spawn, so
turning the setting on needs "SessionPlane: Restart Daemon" (the repair message says so);
the sign-in command is an addition. Slot models (`opus`, `sonnet`, `haiku`, `smallFast`)
are saved as a preset override and edited in the settings screen. Per-account pinning remains
as listed in sections 8 and 9.

### Implementation (TASK-159.5, catalog and credit usage)

On the TASK-159.5 integration branch, not yet merged into the feature branch.

- Catalog: `CopilotApiClient.parseCatalog` keeps `creditPricing` from `/models`
  `billing.token_prices` (nano-AIU per `batch_size` tokens) and marks disabled models
  `unavailable: { code: 'policy-disabled', message: 'Disabled by your Copilot plan or policy' }`.
  `daemon/src/discovery/copilot.ts` (`createCopilotDiscoveryAdapter`) serves `models.discover`
  for the `copilot-proxy` transport without a credential: dashed IDs, `pricingFromCredits`
  (USD at $0.01 per credit plus the credit prices), enabled models first, then unavailable
  ones. Disabled and refused models are shown greyed and unselectable, with the reason, in
  both the composer picker and the settings screen picker (the same combobox).
- Refusals: a 400 `model_not_available_for_integrator` fires the proxy's `onModelRefused`,
  and the client records the model on its token-hash cache entry (cleared with that entry,
  so on token change, 401/403 or daemon restart). Refused models come back from
  `getCatalog` marked "Not available to SessionPlane with this Copilot account", and
  `refusedModels()` adds those absent from `/models`. `catalogRevision()` feeds the
  adapter's `cacheScope`, so the discovery service's 10-minute cache refetches after a
  token change or refusal.
- Slots: `copilotModelEnv` replaces an override naming a disabled or refused model with the
  first enabled model of that family and logs it. The settings screen offers each slot as
  enabled models, Default or Other (custom ID).
- Usage: the proxy reports a delta per successful response through `onUsage`; the server
  adds it to `CopilotUsageStore` (`daemon/src/copilot-usage-store.ts`, `copilot-usage.json` in
  the daemon state dir, debounced atomic writes, flushed on close, entry deleted when the
  session is removed) and publishes `Session.copilotUsage`. Totals survive daemon restarts.
- Spend: for runs on the `copilot-proxy` transport the server ignores the SDK's `costUsd`
  (an estimate at Anthropic prices) and `costFor` adds credits x $0.01, so a session that
  switched profiles shows one USD floor. The webview shows credits beside the spend chip in
  the composer and session header, with requests and token counts in the tooltip.
- Deviations: canonical names for discovered Copilot models are profile-scoped
  (`github-copilot:<id>`) rather than the dotted CAPI IDs, which is harmless while the
  profile is excluded from fallback. Usage keyed by session ID is not migrated if a
  session's ID changes mid-run.

Repair-message mapping in `pushCredential` and `prepareLaunch`: a rejected interactive
`getSession` (the user cancelled VS Code's consent prompt, which rejects rather than
returning undefined) is treated as signed out and clears the daemon credential; a rejected
silent lookup stays an error. MethodNotFound from `setCredential` means the daemon runs
without the Copilot flag ("restart the daemon"); InvalidParams means the daemon refused the
credential's shape and gets its own message. AuthRequired with `data.ghFailure` picks a
message per gh cause (missing, not logged in, timeout, failed); without data it falls back
to the not-logged-in message. A create before the daemon connects throws
`CopilotDaemonNotConnectedError`, which maps to a "try again in a moment" message.

### Endpoint discovery and caching

- `GET https://api.github.com/copilot_internal/user` with the GitHub token returns
  `endpoints.api` [V], which differs by plan (individual, business, enterprise) [R].
  The proxy never hard-codes a CAPI host.
- Results are cached in memory under a SHA-256 hash of the token, with a 30-minute
  TTL, refreshed in the background 5 minutes before expiry, matching VS Code's
  constants [R]. Concurrent lookups share one in-flight request.
- The cache entry is dropped when the token changes, when CAPI answers 401 or 403,
  or when discovery itself fails with 401, 403 or 404.
- Discovery 401 means the token is invalid (state `signed-out`); 403 or 404 means
  the account has no Copilot access (state `no-copilot`) [A: exact status codes for
  a non-Copilot account are unprobed].
- GitHub Enterprise Server and data-residency hosts (`*.ghe.com`) are out of scope
  for the first version: discovery always uses `api.github.com`.

### Request and response bodies

The proxy does not edit request or response bodies. It buffers the JSON body
(Claude Code request bodies are bounded by the context window) so a 401 can be
retried, and forwards it unchanged. Messages, string or block `system`, tools,
`thinking`, `output_config`, `cache_control`, images, `metadata` and `stream` all
pass through; string `system`, tool round trips, prompt caching and base64 image
input all worked through CAPI [V].

**Model ID: no rewriting.** CAPI accepts dashed (`claude-haiku-4-5`), dated
(`claude-haiku-4-5-20251001`) and dotted (`claude-haiku-4.5`) IDs, and reports the
dashed form in responses [V]. The SDK's own IDs therefore work as sent, and the proxy
leaves `model` alone in both directions. VS Code's two-way mapping table [R] is not
reproduced. The trade-off:

- Rewriting through a table built from the CAPI catalog would let the proxy refuse a
  disabled or unknown model before sending, with a SessionPlane message, and would
  survive CAPI dropping dashed IDs later.
- It would also make every request depend on a fresh catalog, add code that has to
  be kept in step with the catalog, and change nothing the user sees while dashed IDs
  are accepted. CAPI's own error for a disabled model reaches the session through the
  error path below.

If CAPI stops accepting dashed IDs, the fix is a request-side lookup in the catalog
the proxy already fetches for `/v1/models`. The catalog's dotted IDs are still
converted to dashed form for `/v1/models` and the model picker, so the picker shows
the IDs CAPI reports back.

**`system`: no conversion.** CAPI accepts a string `system` [V], so VS Code's
conversion to a text-block array [R] is not reproduced.

**Thinking style is not translated.** Haiku 4.5 accepts `thinking.type: enabled`
with `budget_tokens`; Haiku 5.5 rejects that with a 400 and needs
`thinking.type: adaptive` plus `output_config.effort` [V]. Claude Code chooses the
thinking style for the model it is running. The proxy does not rewrite one style into the other, which would change what the
user asked for. Whether Claude Code's choice matches each Copilot model is checked in
the TASK-159.4 live test [A].

### Headers

Outbound headers are built from an allowlist; nothing else from the SDK request is
forwarded:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <GitHub token>`; the SDK's `Authorization` and `x-api-key` are dropped |
| `anthropic-version` | forwarded verbatim |
| `anthropic-beta` | forwarded verbatim (below) |
| `Content-Type`, `Accept` | forwarded |
| `X-GitHub-Api-Version` | `2026-01-09`, a named constant. Required: without it CAPI answers 400 "invalid apiVersion" [V] |
| `X-Request-Id` | fresh UUID per request, also logged |
| `User-Agent` and identity headers | section 5 |

`OpenAI-Intent` and `X-Interaction-Type`, which VS Code sends [R], are optional
[V] and are not sent. `Copilot-Integration-Id` and `Editor-Version` are never sent
(section 5).

### anthropic-beta policy

**Forward every beta unchanged.** CAPI accepted every beta the probe sent, including
the 16 that Claude Code sends and an invented name, and ignores unknown ones; real
betas are honoured and gate body fields (`context_management` without its beta is a
400) [V]. The trade-off against VS Code's allowlist of dated families [R]:

- An allowlist protects against CAPI later rejecting a beta it does not know, and
  limits the proxy to features someone has checked.
- It also breaks requests today: Claude Code sends a body field and the beta that
  enables it together, so stripping the beta while the field stays turns a working
  request into a 400. Every new Claude Code beta would need a SessionPlane release
  before it worked.

The proxy keeps a named denylist constant, empty by default, as the remedy if CAPI
starts rejecting a specific beta. A 400 whose error names a beta is logged with the
beta names (header names and beta names only, never other values) so the denylist
entry is easy to identify. This was tested on one individual plan with Haiku models;
business and enterprise plans may differ.

### count_tokens

The proxy answers an authenticated `POST /v1/messages/count_tokens` itself with 501
and an Anthropic `api_error` envelope (`COUNT_TOKENS_UNSUPPORTED_MESSAGE`), and never
contacts Copilot for it, as VS Code's proxy does [R]. CAPI does serve the route (200
[V]), but a live turn showed Claude Code sending far more token-count calls than
inference calls (33 against 3 when forwarded), and whether Copilot bills or rate-limits
them is unknown. With the local 501, Claude Code tried each count twice (68 local
answers in one turn) and the turn, including tool use, completed normally [V]. The
proxy never estimates a token count itself.

### Streaming

- When the request has `stream: true`, the proxy relays the upstream SSE stream
  frame by frame, in order. It parses frames only to capture usage (below) and to
  find the stream's end; every other frame is written through byte for byte.
- CAPI ends a stream with a literal `data: [DONE]` line after `message_stop` [V].
  That line is not part of Anthropic's SSE format and its data is not JSON, so the
  proxy drops it and ends the response. Whether the SDK would tolerate it is not
  tested and does not need to be. A `[DONE]` that arrives before `message_stop`
  is treated as a truncated stream (Errors, below).
- The proxy honours back-pressure (waits for `drain`), disables Nagle on the
  response socket, and aborts the upstream request when the SDK closes the
  connection.
- No total timeout applies to a stream: long thinking turns are legitimate, and the
  SDK has its own timeout and abort. A connect and response-header timeout of 60 s
  (named constant) guards a hung upstream.
- Streaming combined with tool use or thinking has not been probed; each worked on
  its own [V].

### Errors

- **Before response headers are sent:** upstream non-2xx responses are passed back
  with their status. CAPI uses three error body shapes [V]: Anthropic envelopes
  for body validation, a CAPI shape `{"error": {message, code, param, type}}` for
  model checks, and plain text for a bad API version. An Anthropic envelope is
  forwarded as is. The CAPI shape is converted to an Anthropic envelope that keeps
  CAPI's `message` and appends its `code` (for example `model_not_supported`), so
  the session error banner names the reason. Anything else is wrapped as
  `api_error` with the text, without tokens or URLs. Transport failures become 502
  `api_error`.
- **After headers are sent:** an upstream `event: error` frame is relayed
  unchanged. A transport failure mid-stream, or an upstream end without
  `message_stop`, is reported as one synthesised `event: error` frame (`api_error`,
  "Copilot connection lost") and the response ends.
- **401 from CAPI:** the proxy drops the discovery cache entry and asks the
  credential holder for a fresh token (section 3). If the token changed, it retries
  the request once; the body is buffered, and nothing has reached the SDK yet. If
  the token is the same or the retry also gets 401, it returns 401
  `authentication_error` with a SessionPlane message ("GitHub sign-in for Copilot
  is no longer valid; sign in again from SessionPlane") and reports `signed-out` to
  the daemon status.
- **403 from CAPI:** drop the discovery cache entry, no retry, return 403
  `permission_error` with CAPI's reason when present (account lacks Copilot, or
  quota exhausted) [A: no 403 or 429 was observed, so their bodies are unknown].
  Disabled and unsupported models come back as 400 in the CAPI shape [V].
- **429 and 5xx:** passed through. The SDK already retries these; the proxy does
  not add its own retries.
- The runner's existing failure diagnostics (failed result text, HTTP status) carry
  these messages to the session error banner.

### Usage capture

CAPI reports `usage` and `copilot_usage` (with `total_nano_aiu`) in the
non-streaming body and, for streams, in the final `message_delta` event [V]. The
proxy reads `total_nano_aiu` from there and adds it to an in-memory per-session
total keyed by the session ID from the credential map. The body still reaches the
SDK unchanged; the SDK ignores unknown fields. 1e9 nano-AIU is one GitHub AI credit,
and GitHub's published pricing values a credit at $0.01 [V]. TASK-159.5 surfaces and
persists the total (see "Implementation (TASK-159.5, catalog and credit usage)").


## 3. GitHub token source and lifetime

### Decision: VS Code GitHub sign-in by default, gh CLI as an explicit alternative

A machine-scoped setting `sessionplane.copilotInference.tokenSource` chooses
`vscode` (default) or `gh`. There is no silent fallback from one to the other,
because the two can be different GitHub accounts and the user should know which
account is billed.

- **`vscode`.** The extension calls
  `vscode.authentication.getSession('github', ['read:user', 'user:email'])`, with
  `createIfNone` only from an explicit user action (the opt-in flow or a repair
  button). VS Code shows its own consent prompt naming SessionPlane. These are the
  narrowest scopes that worked in the probe [V], and VS Code owns the stored
  session. The extension sends `{ token, login }` to the daemon over the existing
  authenticated loopback WebSocket through a new RPC,
  `copilotInference.setCredential`, and calls it again from
  `authentication.onDidChangeSessions` when the GitHub session changes or is
  removed (removal sends a clear).
- **`gh`.** The daemon runs `gh auth token --hostname github.com` with `execFile`
  (no shell, 5 s timeout) and reads stdout into memory. The gh token usually
  carries broader scopes (`repo`, `workflow`, and more) than this feature needs;
  the setting's description says so.

### Refresh

GitHub OAuth tokens from both sources do not expire on a timer; they stop working
when revoked or when the user signs out [A: VS Code may rotate sessions]. Refresh is
therefore event-driven:

- `vscode`: on `onDidChangeSessions`, and when the proxy reports a 401, the daemon
  sends a `copilotInference.credentialNeeded` notification; each connected window
  calls `getSession` silently (no `createIfNone`) and pushes the result. If none
  answers within 5 s, the 401 is surfaced as described in section 2.
- `gh`: on a 401 the daemon re-runs `gh auth token` once.

### Where the token lives

- Daemon memory only, in `GitHubCredentialHolder`. It is never written to
  `daemon.json`, session metadata, the profile metadata store, `daemon.log` or any
  cache file; the discovery and catalog caches are keyed by a hash of it.
- Never in the SDK child's environment: the child sees the proxy URL and the
  per-session credential only. `provider-profile.ts` never adds `GH_TOKEN`,
  `GITHUB_TOKEN` or `COPILOT_GITHUB_TOKEN`. Variables the user's own shell already
  exports are left as they are, as for other profiles.
- SessionPlane's SecretStorage is not used for this feature. VS Code's GitHub
  authentication provider and the gh CLI keep their own stores.
- One GitHub identity per daemon. If a window pushes a token for a different login
  while Copilot sessions are running, new requests use the new token and the
  daemon status shows the new login. Per-session account pinning is an open question
  (section 8).
- After a daemon restart with source `vscode`, there is no token until a window
  reconnects and pushes one. Claude runners already need a client's
  `sessions.resume` after a restart, so this adds no new failure path.

## 4. Profile and launch integration

- A shipped preset `COPILOT_INFERENCE_PRESET` (id `github-copilot`, display name
  "GitHub Copilot (unofficial)", harnesses `['claude']`) carries a new profile
  field `transport: 'copilot-proxy'`. It has no base URL or SecretStorage secret of
  its own; the field tells the daemon to resolve both at launch.
- `resolveProfile` for that transport sets `ANTHROPIC_BASE_URL` to the proxy URL,
  `ANTHROPIC_AUTH_TOKEN` to a fresh per-session credential and `ANTHROPIC_API_KEY`
  to the empty string. All other profile behaviour (session env precedence,
  `CLAUDE_CODE_SUBAGENT_MODEL`, model selection, `profiles.set` switching)
  is unchanged.
- The daemon refuses to launch the transport when the feature flag is off, when no
  token is held, or when discovery reports `signed-out` or `no-copilot`. The error
  names the repair step instead of starting a turn that will fail.
- Model catalog: the preset's catalog comes from CAPI through a `models.discover`
  adapter (TASK-159.5). Discovered entries get profile-scoped canonical names; the shipped
  Haiku 4.5 entry keeps `CANONICAL_MODELS.claudeHaiku45`. Fallback translation is not needed
  while the profile is excluded from fallback chains.
- **Default models come from the catalog, through the SDK environment.** Claude
  Code's built-in default IDs fail on CAPI: `claude-sonnet-4-5` is
  `model_not_supported`, `claude-sonnet-4-6` is `model_deprecated`,
  `claude-opus-5` and `claude-opus-5-5` are disabled by policy on the probed plan,
  and `claude-opus-4-5` is `model_not_available_for_integrator` because no
  `Copilot-Integration-Id` is sent [V]. Agent SDK 0.3.283 honours
  `ANTHROPIC_SMALL_FAST_MODEL` and `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` [V].
  So for this transport `resolveProfile` sets:
  - `ANTHROPIC_MODEL` (through the existing primary model) and
    `CLAUDE_CODE_SUBAGENT_MODEL` from the profile, as for other profiles;
  - `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`,
    `ANTHROPIC_DEFAULT_HAIKU_MODEL` and `ANTHROPIC_SMALL_FAST_MODEL` to models the
    CAPI catalog lists as enabled for `/v1/messages`, in dashed form.

  The profile stores one model per slot. When the preset is first set up, each slot
  defaults to an enabled catalog model of the same family, taken in catalog order;
  the user can change any slot in the profile settings. A family with no enabled
  model leaves its variable unset, so choosing that alias fails with CAPI's own
  error. The small fast model (titles, summaries and other background requests)
  defaults to the enabled Haiku model; if none is enabled it falls back to the
  profile's primary model, and the profile settings say so, because otherwise every
  background request would fail.

  Why the environment and not a proxy rewrite: the environment makes Claude Code
  request, display and record in the transcript the model that actually runs. A
  proxy rewrite would let the transcript and the `/model` display name one model
  while another answered, which is the silent substitution the profile system
  avoids elsewhere. The environment is enough because Claude Code reads it for every
  built-in alias [V]; the proxy needs no model logic.
- **Integrator-gated models.** Some models are available only to registered
  integrators (`model_not_available_for_integrator` on `claude-opus-4-5`) [V].
  SessionPlane will not send an integration ID it does not own (section 5), so those
  models are unavailable. If CAPI's `/models` lists them as enabled, the catalog
  adapter cannot tell them apart in advance; a 400 with that code marks the model
  unavailable on the client's token-hash cache entry, and the picker shows it as "Not
  available to SessionPlane with this Copilot account" (TASK-159.5) [V: `/models` omits
  `claude-opus-4-5`, which answers 400 with that code].
- The Copilot profile is excluded from quota fallback chains in the first version:
  Copilot quota errors are unclassified [A].

## 5. Client identity

- `User-Agent: SessionPlane/<extension version> (claude-agent-sdk/<SDK version>)`.
  The SDK's own user agent is replaced, so the request describes what is actually
  calling CAPI: SessionPlane, using the Claude Agent SDK.
- Never sent: `Copilot-Integration-Id` (SessionPlane has none registered, and any
  first-party value would be impersonation), `Editor-Version` or
  `Editor-Plugin-Version` naming VS Code or Copilot Chat, and any user agent that
  starts with `vscode`, `GitHubCopilot` or `copilot`. VS Code's
  `vscode_claude_code` prefix [R] is VS Code's own identity and is not reused.
- The probe succeeded with an accurate user agent (`sessionplane-probe/0.1`) and no
  integration ID [V]. If CAPI starts rejecting requests without a first-party
  identity, the feature stops working and says so; it does not adopt one.

## 6. Opt-in and risk notice

1. **Setting.** `sessionplane.copilotInference.enabled`, machine scope, default
   false. Machine scope stops a repository's `.vscode/settings.json` from turning
   on a feature that spends the user's Copilot credits. The extension adds
   `SESSIONPLANE_COPILOT_INFERENCE=1` to the daemon environment at spawn, the same
   pattern TASK-160 uses; with the flag off the daemon rejects the transport and
   does not start the proxy.
2. **Preset visibility.** The "GitHub Copilot (unofficial)" preset appears in New
   Session with Provider and in profile settings only when the setting is on and the
   workspace is trusted.
3. **Risk notice.** The first time the user selects the preset, a modal dialog
   says, in plain terms: the Copilot endpoint SessionPlane uses is undocumented for
   third-party tools; GitHub has not approved this use and could change it or
   restrict accounts that use it; requests count against the user's Copilot premium
   requests or credits; use is at the user's own risk. Buttons: "Use at my own risk"
   and "Cancel". The acceptance is stored in extension `globalState` with a notice
   version number; changing the notice text bumps the version and asks again.
4. **Sign-in.** After acceptance, with source `vscode`, the extension requests the
   GitHub session with `createIfNone`, so VS Code's consent prompt follows. Cancelling
   it leaves the session unstarted with the sign-in repair message.
5. **Persistent labelling.** The profile chip in the session header and the profile
   picker show "(unofficial)". The setting's description and the user
   documentation page for providers repeat the notice.

## 7. Verified and assumed facts

[V] facts were observed on one individual plan with Haiku 4.5 and 5.5 unless the row
says otherwise.

| Fact | Status |
| --- | --- |
| CAPI serves `/v1/messages` in Anthropic format with a GitHub OAuth bearer, no session-token exchange | [V] |
| Both gh CLI and VS Code sign-in tokens (`read:user`, `user:email`) work | [V] |
| `copilot_internal/user` returns `endpoints.api` | [V] |
| An accurate SessionPlane user agent without `Copilot-Integration-Id` is accepted | [V] |
| Some models are refused without an integration ID (`model_not_available_for_integrator`) | [V] `claude-opus-4-5` |
| `{api}/models` lists Claude models with `supported_endpoints` and policy state | [V] |
| Streaming SSE works and ends with a non-JSON `data: [DONE]` line | [V] |
| `usage` and `copilot_usage` arrive in the final `message_delta` of a stream | [V] |
| Tool round trips, `cache_control` and base64 images work | [V] |
| `budget_tokens` thinking works on Haiku 4.5, rejected on Haiku 5.5 (needs adaptive plus `output_config.effort`) | [V] |
| Dashed, dated and dotted model IDs are accepted; responses report dashed IDs | [V] |
| String `system` is accepted | [V] |
| Every `anthropic-beta` value is accepted; unknown ones are ignored; real ones gate body fields | [V] |
| `count_tokens` returns 200 | [V] |
| `X-GitHub-Api-Version` is required; intent headers are optional | [V] |
| 1e9 nano-AIU is one AI credit, worth $0.01 | [V] with GitHub's published pricing |
| Agent SDK honours `ANTHROPIC_SMALL_FAST_MODEL` and `ANTHROPIC_DEFAULT_*_MODEL` | [V] SDK 0.3.283 |
| Claude Code's built-in default model IDs are refused by CAPI | [V] |
| 400 bodies come in Anthropic, CAPI and plain-text shapes | [V] |
| 30-minute discovery TTL; 401/403 invalidation | [R] |
| 403 and 429 bodies; status codes for a non-Copilot account | [A] not reachable with the one test account; 401 bodies seen: `{"message":"Bad credentials"}` on discovery, plain text `unauthorized: token authentication failed` on `/v1/messages` and `/models` |
| Streaming combined with tools and thinking in one turn | [V] Haiku 4.5 and 5.5 (TASK-159.4 live test) |
| Claude Code's thinking style per model | [V] Haiku 4.5 `enabled` + `budget_tokens`; Haiku 5.5, Sonnet 5, Sonnet 5.5 `adaptive` + `output_config.effort`; no 400s. Claude Code 2.1.337 |
| Sonnet 5 and 5.5 calls | [V] 200 |
| Opus and Fable calls; business and enterprise plans | [A] untested (disabled on the probed plan) |
| GitHub tokens from both sources have no timed expiry | [A] |

## 8. Open questions

Answered by the TASK-159.4 live test (individual plan; models enabled there: Haiku 4.5 and 5.5, Sonnet 5 and 5.5):

1. CAPI's 403 and 429 bodies: still unknown. A non-Copilot account and exhausted credits
   were not reachable, and a 429 was not induced. Still open.
2. Streaming with tool use and thinking in one turn works (Haiku 4.5 and 5.5).
3. Claude Code picked a style each model accepted (section 7 table); Opus untested.
4. `/models` does not mark integrator-gated models: the gated `claude-opus-4-5` is absent
   from the list and answers 400 `model_not_available_for_integrator` only when requested.
   All four models listed as enabled returned 200; policy-disabled ones answer
   `model_not_supported`. A gated model listed as enabled on another plan is not ruled out.

Decided at approval:

- Token source: VS Code GitHub sign-in by default, gh CLI as an explicit
  alternative, no automatic fallback between them.
- A running session follows the daemon's current GitHub account; it is not pinned
  to the account it started with.
- The Copilot profile stays excluded as a quota-fallback target.
- When no Haiku model is enabled, background requests use the profile's primary
  model (section 4).

## 9. Subtasks and scope

| Subtask | Original scope | Scope change (applied to the tasks) |
| --- | --- | --- |
| TASK-159.2 probe | streaming, tools, thinking, caching, images, dashed IDs, betas, units | Done as far as this design needs. The questions left in section 8 move to the TASK-159.4 live test. |
| TASK-159.3 proxy | listener, auth, forwarding with model ID rewriting, `/v1/models`, count_tokens, 401/403, tests covering ID mapping and beta filtering | Narrow to the proxy core against a fake upstream: listener and Host/Origin checks, per-session credentials, routes including `count_tokens` forwarding, outbound header allowlist, SSE relay with `[DONE]` handling, error-shape conversion, usage capture. Drop model ID rewriting and beta filtering from its acceptance criteria and tests (sections 2 and 4). |
| TASK-159.6 (new) | none | Daemon CAPI client and credential plumbing: `GitHubCredentialHolder`, gh CLI reader, `copilotInference.setCredential` and `credentialNeeded` RPCs, discovery cache with invalidation, CAPI catalog for `/v1/models`, the 401 refresh-and-retry path, the feature flag, the `copilot-proxy` transport in `provider-profile.ts` including the default-model variables, and daemon status. Depends on 159.3. Splitting keeps each brief near 40 tool calls. |
| TASK-159.4 extension | preset, sign-in, repair message, live turn with tools | Add: the machine-scoped enable and token-source settings, the risk notice with versioned acceptance, the trusted-workspace rule, the "(unofficial)" labelling, the per-slot default model settings, the user documentation for providers, and the section 8 questions in the live test. Depends on 159.6 instead of 159.3 directly. |
| TASK-159.5 catalog and usage | enabled models, disabled with reason, per-session credits | Add: a `models.discover` adapter for the preset; slot defaults from the catalog; a protocol field for per-session Copilot usage; `ModelPricing` converted from credits at $0.01; marking integrator-gated models. Showing disabled models needs a disabled field on `ModelChoice` (the same gap TASK-160 records), so the subtask either adds it or hides disabled models and says so. |

## 10. Risks

- **Terms.** GitHub may restrict accounts that use CAPI from third-party tools. The
  opt-in and notice (section 6) are the mitigation; there is no technical one.
- **Endpoint drift.** CAPI is undocumented and may change headers, IDs or the
  discovery shape without notice. The API version header and the beta denylist are
  named constants so a fix is a one-line change. Forwarding every beta and every
  model ID as sent means a CAPI change shows up as a 400 in the session, with the
  beta or model named in the log.
- **Runner outliving the daemon.** A future runtime host (TASK-9.5) that keeps the
  `claude` process alive across a daemon restart would lose the proxy, whose port
  and credentials die with the daemon. That work must either restart Copilot
  sessions or give the proxy a stable address.

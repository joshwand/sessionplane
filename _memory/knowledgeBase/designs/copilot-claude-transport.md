# Copilot inference for Claude sessions

Status: proposed, awaiting user approval (TASK-159.1). No code exists. Parent task
TASK-159; implementation subtasks TASK-159.2 to 159.5 (section 9).

A Claude session keeps the Claude Agent SDK harness, the `claude` binary and the
Claude transcript format. Only inference moves: the SDK talks to a daemon-owned
loopback proxy, and the proxy forwards to GitHub Copilot's API (CAPI) Messages
endpoint with the user's GitHub OAuth token, so the turn is billed to the user's
Copilot plan. No Anthropic credential is needed.

Evidence: the 2026-12-01 probe and the VS Code agent host source at commit
`b7d728f0b7a26ae9d9a749481e2b1b8ab64a60d5`, both summarised in
[GitHub Copilot facts](../reference/github-copilot.md). Markers: **[V]** observed
by the probe; **[R]** read in VS Code's MIT agent host source, not run by us;
**[A]** design assumption, to be confirmed by TASK-159.2 or during implementation.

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

- **Units.** Both report Copilot cost in AI credits (AIC) and leave `ModelPricing`
  empty, because `ModelPricing` is USD per million tokens and Copilot does not
  report dollars.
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
| `POST /v1/messages/count_tokens` | See count_tokens below. |
| anything else | 404 with an Anthropic error envelope (`not_found_error`). |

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

### Request rewriting

The proxy changes as little as possible. It reads the JSON body (Claude Code
request bodies are bounded by the context window, so buffering is acceptable),
applies these edits and forwards it:

1. **Model ID.** The SDK sends dashed IDs (`claude-haiku-4-5`); CAPI lists dotted
   ones (`claude-haiku-4.5`) [V]. The proxy builds a two-way table from the CAPI
   catalog: each catalog ID's SDK form replaces dots with dashes. A request model
   found in the table is rewritten; one that is not is forwarded unchanged, so
   CAPI's own error reaches the user. The proxy does not guess at unknown IDs with
   a pattern. Whether CAPI accepts dashed IDs directly is a TASK-159.2 question; if
   it does, the request rewrite stays anyway so the catalog lookup also validates
   the model.
2. **`system`.** A string `system` becomes a one-element text-block array, as VS
   Code does [R]. Whether CAPI rejects the string form is unprobed [A].
3. Everything else (messages, tools, `thinking`, `cache_control`, images,
   `metadata`, `stream`) passes through unchanged.

In responses, `message.model` is mapped back to SDK form when it is a dotted
catalog ID, in the non-streaming body and in the `message_start` SSE event. The
probe's response already carried a dashed, dated ID (`claude-haiku-4-5-20251001`)
[V], which is left as it is.

### Headers

Outbound headers are built from an allowlist; nothing else from the SDK request is
forwarded:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <GitHub token>`; the SDK's `Authorization` and `x-api-key` are dropped |
| `anthropic-version` | forwarded verbatim |
| `anthropic-beta` | filtered (below); omitted when nothing survives |
| `Content-Type`, `Accept` | forwarded |
| `X-GitHub-Api-Version` | `2026-01-09` [R], a named constant |
| `X-Request-Id` | fresh UUID per request, also logged |
| `OpenAI-Intent`, `X-Interaction-Type` | `messages-proxy` [R]; describe the request kind. Kept only if TASK-159.2 shows CAPI needs them [A] |
| `User-Agent` and identity headers | section 5 |

`Copilot-Integration-Id` and `Editor-Version` are never sent (section 5).

### anthropic-beta policy

- Allowlist of beta families, a named constant: `interleaved-thinking`,
  `context-management`, `advanced-tool-use`, `per-turn-control`,
  `thinking-display-updates` [R]. A beta value is kept when it is one of these
  family names followed by a date suffix; all others are dropped.
- Dropped names (never values of other headers) are logged at debug level once per
  session, so a missing feature can be traced to the filter.
- TASK-159.2 records whether CAPI rejects unknown betas and whether betas outside the
  list (for example 1M context or prompt-caching scope betas) work. The list is
  updated from that evidence; the default stays allowlist-based, because an
  unknown beta rejected by CAPI would fail every turn.

### count_tokens

Claude Code calls `count_tokens` for some context accounting. The first version
forwards `POST /v1/messages/count_tokens` to `{api}/v1/messages/count_tokens` with
the same rewriting if TASK-159.2 finds that CAPI serves it. If CAPI does not, the
proxy returns 501 with an Anthropic `api_error` envelope, as VS Code does [R]. The
proxy never estimates a token count itself. TASK-159.2 also records how Claude Code
behaves on a 501 (whether `/context` and auto-compaction still work).

### Streaming

- When the request has `stream: true`, the proxy relays the upstream SSE stream. It
  parses frames only to rewrite `message_start` and to capture usage (below); every
  other frame is written through byte for byte, in order.
- The proxy honours back-pressure (waits for `drain`), disables Nagle on the
  response socket, and aborts the upstream request when the SDK closes the
  connection.
- No total timeout applies to a stream: long thinking turns are legitimate, and the
  SDK has its own timeout and abort. A connect and response-header timeout of 60 s
  (named constant) guards a hung upstream.

### Errors

- **Before response headers are sent:** upstream non-2xx responses are passed back
  with their status. If the body is an Anthropic error envelope it is forwarded
  as is; otherwise the proxy wraps it in one (`api_error`, message without tokens
  or URLs). Transport failures become 502 `api_error`.
- **After headers are sent:** an upstream `event: error` frame is relayed
  unchanged. A transport failure mid-stream is reported as one synthesised
  `event: error` frame (`api_error`, "Copilot connection lost") and the response
  ends.
- **401 from CAPI:** the proxy drops the discovery cache entry and asks the
  credential holder for a fresh token (section 3). If the token changed, it retries
  the request once; the body is buffered, and nothing has reached the SDK yet. If
  the token is the same or the retry also gets 401, it returns 401
  `authentication_error` with a SessionPlane message ("GitHub sign-in for Copilot
  is no longer valid; sign in again from SessionPlane") and reports `signed-out` to
  the daemon status.
- **403 from CAPI:** drop the discovery cache entry, no retry, return 403
  `permission_error` with CAPI's reason when present (account lacks Copilot, model
  disabled by policy, or quota exhausted) [A: shapes unprobed].
- **429 and 5xx:** passed through. The SDK already retries these; the proxy does
  not add its own retries.
- The runner's existing failure diagnostics (failed result text, HTTP status) carry
  these messages to the session error banner.

### Usage capture

CAPI responses carry `copilot_usage` with `total_nano_aiu` [V]. The proxy reads it
from the non-streaming body, or from whichever SSE event carries it [A: unprobed for
streams], and adds it to an in-memory per-session total keyed by the session ID
from the credential map. The body still reaches the SDK unchanged; the SDK ignores
unknown fields. Surfacing the total is TASK-159.5.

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
  adapter (TASK-159.5). Canonical names are the dotted CAPI IDs, which already match
  `CANONICAL_MODELS.claudeHaiku45` and the dotted style used elsewhere, so fallback
  translation between this profile and the Anthropic preset works.
- Claude Code makes background requests (titles, summaries) on its small fast model.
  If that model is disabled on the user's plan those requests fail. Which IDs the
  CLI sends, and whether `ANTHROPIC_DEFAULT_HAIKU_MODEL` must point at an enabled
  model, is a TASK-159.2 question. The proxy never swaps in a different model without telling the user.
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
   GitHub session with `createIfNone`, so VS Code's consent prompt follows.
5. **Persistent labelling.** The profile chip in the session header and the profile
   picker show "(unofficial)". The setting's description and the user
   documentation page for providers repeat the notice.

## 7. Verified and assumed facts

| Fact | Status |
| --- | --- |
| CAPI serves `/v1/messages` in Anthropic format with a GitHub OAuth bearer, no session-token exchange | [V] non-streaming, one model |
| Both gh CLI and VS Code sign-in tokens (`read:user`, `user:email`) work | [V] |
| `copilot_internal/user` returns `endpoints.api` | [V] |
| An accurate SessionPlane user agent without `Copilot-Integration-Id` is accepted | [V] |
| `{api}/models` lists Claude models with `supported_endpoints` and policy state | [V] |
| Responses carry `copilot_usage` with `total_nano_aiu` | [V] non-streaming |
| Dotted model IDs required; dashed rejected | [R] VS Code rewrites; rejection unprobed |
| String `system` must become a block array | [R] VS Code converts; requirement unprobed |
| Beta allowlist contents | [R] |
| Intent and API-version headers needed | [R] sent by VS Code; necessity unprobed |
| CAPI has no `count_tokens` | [R] VS Code returns 501; CAPI unprobed |
| 30-minute discovery TTL; 401/403 invalidation | [R] |
| SSE, tools, thinking, `cache_control`, images pass through | [R] VS Code passes them; unprobed by us |
| Error codes for a non-Copilot account, disabled model, exhausted quota | [A] |
| GitHub tokens from both sources have no timed expiry | [A] |

## 8. Open questions

Depending on the TASK-159.2 probe:

1. Does streaming SSE work, and in which event does `copilot_usage` appear?
2. Do tool use, extended thinking (including interleaved thinking), `cache_control`
   and image input work unchanged?
3. Are dashed model IDs and a string `system` rejected? With what error bodies?
4. Which `anthropic-beta` values are rejected, and is the rejection per value or for
   the whole request? Do the 1M-context and other current Claude Code betas work?
5. Does CAPI serve `count_tokens`? How does Claude Code behave when it gets 501?
6. Are `OpenAI-Intent` and `X-Interaction-Type` required?
7. What is the relationship between `total_nano_aiu` and AI credits (1e9 nano-AIU
   per credit is the working assumption from the haiku-4.5 price match), and what
   is a credit worth in dollars from a primary source?
8. What do CAPI's 403 and 429 bodies look like for a disabled model, a non-Copilot
   account and exhausted premium requests?
9. Which model IDs does Claude Code send for background requests, and what happens
   when that model is disabled?

For the user:

10. Token source: is VS Code sign-in as the default, with gh CLI as an opt-in
    alternative and no automatic fallback, acceptable?
11. Should a session be pinned to the GitHub account it started with, refusing
    requests after the daemon's account changes, or follow the current account as
    proposed?
12. Should the Copilot profile be allowed as a quota-fallback target once Copilot
    quota errors are classified, or stay excluded?

## 9. Subtasks and proposed scope changes

| Subtask | Current scope | Proposed change |
| --- | --- | --- |
| TASK-159.2 probe | streaming, tools, thinking, caching, images, dashed IDs, betas, units | Add questions 5, 6, 8 and 9 from section 8, and the string-`system` check. It still needs the user to run it or grant permission to use their token. |
| TASK-159.3 proxy | listener, auth, forwarding, `/v1/models`, count_tokens, 401/403, tests | Narrow to the proxy core against a fake upstream: listener and Host/Origin checks, per-session credentials, routes, ID mapping, beta and header filtering, SSE relay with `message_start` rewrite, error mapping, usage capture. |
| New TASK-159.6 (proposed) | none | Daemon CAPI client and credential plumbing: `GitHubCredentialHolder`, gh CLI reader, `copilotInference.setCredential` and `credentialNeeded` RPCs, discovery cache with invalidation, CAPI catalog for `/v1/models`, the 401 refresh-and-retry path, the feature flag, the `copilot-proxy` transport in `provider-profile.ts`, and daemon status. Depends on 159.3. Splitting keeps each brief near 40 tool calls. |
| TASK-159.4 extension | preset, sign-in, repair message, live turn with tools | Add: the machine-scoped enable and token-source settings, the risk notice with versioned acceptance, the trusted-workspace rule, the "(unofficial)" labelling, and the user documentation for providers. Depends on 159.6 instead of 159.3 directly. |
| TASK-159.5 catalog and usage | enabled models, disabled with reason, per-session credits | Add: a `models.discover` adapter for the preset; a protocol field for per-session Copilot usage; showing disabled models needs a disabled field on `ModelChoice` (the same gap TASK-160 records), so the subtask either adds it or hides disabled models and says so. Units are AIC, pending question 7. |

## 10. Risks

- **Terms.** GitHub may restrict accounts that use CAPI from third-party tools. The
  opt-in and notice (section 6) are the mitigation; there is no technical one.
- **Endpoint drift.** CAPI is undocumented and may change headers, IDs or the
  discovery shape without notice. The API version header and beta allowlist are
  named constants so a fix is a one-line change.
- **Runner outliving the daemon.** A future runtime host (TASK-9.5) that keeps the
  `claude` process alive across a daemon restart would lose the proxy, whose port
  and credentials die with the daemon. That work must either restart Copilot
  sessions or give the proxy a stable address.

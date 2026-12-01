# GitHub Copilot integration facts

Research and probe results for two possible integrations: running Claude Agent SDK
sessions with inference billed to a Copilot subscription, and hosting the Copilot
agent itself as a third provider. Gathered 2026-12-01; recheck before relying on
anything marked preview or undocumented.

## Copilot API (CAPI) serves the Anthropic Messages API

Source: microsoft/vscode at `b7d728f0b7a26ae9d9a749481e2b1b8ab64a60d5`, under
`src/vs/platform/agentHost/node/` (`claude/claudeSdkOptions.ts`,
`claude/claudeProxyService.ts`, `claude/claudeProxyAuth.ts`,
`claude/claudeModelId.ts`, `claude/anthropicBetas.ts`,
`shared/copilotApiService.ts`, `shared/loopbackProxyServer.ts`).

VS Code's Claude harness (`chat.agentHost.claudeAgent.enabled`) runs the Claude
Agent SDK locally. When signed in to GitHub it points the SDK at a loopback proxy:

- `ANTHROPIC_BASE_URL` is the proxy (HTTP on 127.0.0.1, random port) and
  `ANTHROPIC_AUTH_TOKEN` is `<per-start 256-bit nonce>.<sessionId>`. The GitHub
  token never reaches the SDK process. Port and nonce are not published, so other
  clients cannot reuse this proxy.
- Routes: `GET /v1/models` (CAPI catalog filtered to Messages-capable Claude
  models, IDs converted to SDK form), `POST /v1/messages`,
  `POST /v1/messages/count_tokens` returns 501.
- Upstream: the GitHub OAuth token is sent directly as `Authorization: Bearer`;
  there is no Copilot session-token exchange. The base URL comes from
  `GET https://api.github.com/copilot_internal/user` (`endpoints.api`), which
  differs by plan (individual accounts get `https://api.individual.githubcopilot.com`).
- Request changes are small: model ID rewrite (`claude-haiku-4-5` to
  `claude-haiku-4.5`, reversed in `message_start`), string `system` converted to a
  text-block array, `anthropic-beta` filtered to an allowlist of dated families
  (`interleaved-thinking`, `context-management`, `advanced-tool-use`,
  `per-turn-control`, `thinking-display-updates`). Tools and SSE pass through.
- Headers: `X-GitHub-Api-Version: 2026-01-09`, `OpenAI-Intent: messages-proxy`,
  `X-Interaction-Type: messages-proxy`, `X-Request-Id`, forwarded
  `anthropic-version`; `Copilot-Integration-Id` deliberately omitted (the derived
  value can lock out premium models). VS Code rewrites the user agent to
  `vscode_claude_code/...` for server-side identification.
- Responses carry `copilot_usage` (per-token-type pricing and `total_nano_aiu`),
  which the SDK strips; VS Code captures it to report credits.
- OAuth scopes: `read:user`, `user:email`.

## Probe results (individual Copilot plan, 2026-12-01)

A direct request with an honest `sessionplane-probe/0.1` user agent succeeded with
both token sources:

| Token | `/copilot_internal/user` | `POST {api}/v1/messages` (claude-haiku-4.5) |
| --- | --- | --- |
| `gh auth token` | 200 | 200 |
| VS Code GitHub auth session (`read:user`, `user:email`) | 200 | 200 |

- The response is native Anthropic format: `stop_reason`, `usage` with cache
  creation and read fields, `model: claude-haiku-4-5-20251001`, plus `copilot_usage`.
- Quota headers include `x-quota-snapshot-premium_interactions` (1500 entitled on
  this plan, overage not permitted).
- `{api}/models` lists Claude models with `supported_endpoints` including
  `/v1/messages` and a policy state. Haiku 4.5/5.5 and Sonnet 5/5.5 were enabled;
  Opus and Fable models were disabled (cause unconfirmed: per-model policy or plan).
- Not yet tested through CAPI: streaming, tool use, thinking, prompt caching,
  dashed model IDs, unfiltered beta headers.
- Pricing: `copilot_usage` priced haiku-4.5 input at 1e11 nano-AIU per million
  tokens (100 units), and the Copilot SDK's `listModels()` gives the same model
  input 100, output 500, cache write 125, cache read 10 per million, in the unit
  `vscode.lm` labels AICs (it lists haiku-5.5 at 10 input, 50 output). The dollar
  value of an AIC is not yet confirmed from a primary source.

## Terms status

No GitHub documentation describes third-party use of CAPI or
`/copilot_internal/`. Unofficial proxies (`copilot-api`, LiteLLM's
`github_copilot` provider) warn of possible account restriction. Treat the direct
path as undocumented and at the user's risk; never impersonate a first-party
client identity.

## VS Code Language Model API (`vscode.lm`)

Probe in VS Code 1.148.0 via an extension calling
`vscode.lm.selectChatModels({ vendor: 'copilot' })`:

- Lists Copilot models from all vendors (Claude, GPT, Gemini, others) with
  `maxInputTokens`, pricing fields and capabilities.
- Tool calls with `toolMode: Required` and a tool-result round trip work.
- Runtime exposes a `System` role and a thinking part, although
  `@types/vscode` 1.146.0 declares neither (proposed or untyped API).
- Responses expose only `stream` and `text`: no usage, stop reason or cache control.
- Requires a running VS Code extension host, which conflicts with sessions that
  outlive VS Code. A translation bridge would be lossy compared with CAPI.

## Copilot agent harness

- Copilot SDK (`github/copilot-sdk`, MIT, described as GA). Verified by the
  TASK-160.1 spike (`spikes/copilot-sdk/FINDINGS.md`, on its branch until merged):
  - npm `@github/copilot-sdk` 1.0.34; `@microsoft/copilot-sdk` does not resolve yet.
    The native runtime is bundled in a per-platform optional package (184 MB), so
    no Copilot CLI install is needed.
  - JSON-RPC to the runtime as a stdio child, a TCP child, an external runtime by
    URI, or experimental in-process FFI. A second client can attach to a live
    session over TCP.
  - The permission handler is a holdable async callback (35 s verified);
    `permission.requested` carries the `requestId`, the handler does not.
    `abort()` cancels pending permissions.
  - Caller-chosen session IDs; sessions persist in
    `<baseDirectory>/session-state/<id>/events.jsonl`. After `resumeSession`,
    `getEvents()` returns messages, tool and permission events, not deltas.
    `sessionIdleTimeoutSeconds` is opt-in, disabled by default.
  - Default auth used the `gh` CLI login; `gitHubToken` per client, env tokens and
    BYOK are documented. `listModels()` includes Claude models with token prices.
  - Docs: https://docs.github.com/en/copilot/how-tos/copilot-sdk
- Copilot CLI over ACP (`copilot --acp --stdio`), public preview since
  2026-01-28; no documented resume method; a 2025 issue (github/copilot-cli#845)
  reported unprompted writes and shell commands.
- Agent Host Protocol: open spec (https://microsoft.github.io/agent-host-protocol/,
  versions 1.0.0, 1.1.0, 1.2.0 draft), TypeScript client
  `@microsoft/agent-host-protocol`. VS Code's agent host runs Copilot, Claude and
  Codex adapters behind it. TASK-9.10 rejected hosting the VS Code server binary
  (license, missing per-session credentials and `stopTask`, sessions lost on host
  restart); see `spikes/agent-host/FINDINGS.md`. Connecting as a client to a host
  the user runs has not been evaluated.

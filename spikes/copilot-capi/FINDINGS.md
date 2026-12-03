# CAPI Messages probe (TASK-159.2)

Rerun with `node probe.mjs [scenario ...]` (scenarios: models, streaming, tools, thinking,
caching, image, modelIds, betas, betaExtras, countTokens, usage). The script uses
`gh auth token` in-process, identifies as `sessionplane-probe/0.2`, never prints the token,
and writes trimmed output to `results.json` (a rerun overwrites it with the scenarios run).

Environment: individual Copilot plan (Pro-sized, 1500 entitlement), API base
`https://api.individual.githubcopilot.com` from `/copilot_internal/user`. Cheapest
Messages model was `claude-haiku-5.5` (10 credits/M input); `claude-haiku-4.5` was used
where budgeted thinking was needed. Total requests sent by the script: 57, of which 6 were base-URL discovery calls and 1 a models listing, leaving 50 message calls (plus 2 manual curl calls for discovery and the model list).

## Results

| Scenario | Result | Detail |
| --- | --- | --- |
| Streaming SSE | Works | Events: message_start, content_block_start, ping, content_block_delta, content_block_stop, message_delta, message_stop, then a literal `data: [DONE]` line (not valid JSON; the proxy must tolerate or drop it). `message_start` carries usage; the final `message_delta` carries `usage` and `copilot_usage`. |
| Tool use | Works | Forced `tool_use` returned (`stop_reason: tool_use`), `tool_result` round trip returned text. Content blocks include `caller: {type: direct}`. |
| Extended thinking | Partial | `thinking: {type: enabled, budget_tokens: 1024}` works on `claude-haiku-4.5` (thinking block with signature, 118 thinking tokens). On `claude-haiku-5.5` it is rejected: 400 `"thinking.type.enabled" is not supported for this model. Use "thinking.type.adaptive" and "output_config.effort"`. `thinking: {type: adaptive}` is accepted on 5.5. Models list `max_thinking_budget`/`min_thinking_budget` for budgeted models and `adaptive_thinking` plus `reasoning_effort` for newer ones. |
| Prompt caching | Works | 11798-token system block with `cache_control`: first call `cache_creation_input_tokens: 11798`, second `cache_read_input_tokens: 11798`. `copilot_usage` bills cache_write then cache_read separately. |
| Image input | Works | 16x16 red base64 PNG, answer "Red". |
| Model IDs | Dashed and dotted both accepted | `claude-haiku-5-5`, `claude-haiku-5.5`, `claude-haiku-4-5`, `claude-haiku-4.5`, `claude-haiku-4-5-20251001` all returned 200. Response `model` is always the dashed form (`claude-haiku-5-5`, `claude-haiku-4-5-20251001`). |
| anthropic-beta | Nothing rejected | Sixteen Claude Code betas (from the Claude Code binary in claude-agent-sdk 0.3.283) sent together and individually, all 200. A made-up beta name was also 200, and the full set on haiku-4.5 was 200. CAPI ignores unknown betas. A body field that needs a beta (`context_management`) is accepted with the header and rejected without it: 400 `context_management: Extra inputs are not permitted`. So betas are passed through and do gate features. |
| count_tokens | Works | `POST /v1/messages/count_tokens` returned 200 `{"input_tokens":10}`. VS Code's proxy returns 501 by choice. |
| Pricing units | See below | |

## Beta headers

Nothing failed, so no header must be filtered for correctness on this plan. Because CAPI
accepts any beta name, the filter is a policy choice: VS Code allowlists
`interleaved-thinking`, `context-management`, `advanced-tool-use`, `per-turn-control`,
`thinking-display-updates`. Not verified: whether the stripped betas (for example
`context-1m`, `fast-mode`, `extended-cache-ttl`) silently change billing or behaviour, and
whether other plans or models reject betas.

## Pricing units

`copilot_usage.total_nano_aiu` equals the sum over `token_details` of
`token_count * cost_per_batch / batch_size`. Example, haiku-5.5, 18 input and 4 output
tokens: 18*10e9/1e6 + 4*50e9/1e6 = 380000 nano-AIU, as returned.

- 1 AIU = 1e9 nano-AIU, and 1 AIU is the GitHub AI Credit. Haiku 4.5 `cost_per_batch`
  input 1e11 nano per million equals 100 credits per million, and the published table
  lists Haiku 4.5 input at 100 credits ($1.00) per million, cached input 10, output 500;
  Haiku 5.5 at 10, 1 and 50 credits. All match the API numbers.
- Per GitHub docs, 1 AI credit = $0.01 and premium request units were replaced by credits
  on 2026-06-01. Sources: https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing
  and https://github.blog/changelog/2026/04/27/github-copilot-is-moving-to-usage-based-billing/
- The `x-quota-snapshot-premium_interactions` header (`ent=1500`, `rem`, `totRem`) is in
  credits: `totRem` fell from 1437.1 to 1436.9 across the probe, consistent with the
  roughly 0.2 credits (about 2e8 nano-AIU) the requests billed. Pro-sized plans
  include 1500 credits per month per the docs.
- Cache write is priced at 1.25 times input (12.5 credits/M on haiku 5.5); the docs
  table did not list it. Inferred from `copilot_usage`.

Confidence: high that nano-AIU / 1e9 = credits and 1 credit = $0.01. The quota header
unit match is inferred from a small sample (header shows one decimal).

## Design follow-up checks

- `system` as a plain string and as an array of text blocks: both 200. VS Code's
  string-to-array conversion is not needed on this plan.
- Intent headers: omitting `OpenAI-Intent` alone, or `X-Interaction-Type` alone, still
  returned 200. Omitting `X-GitHub-Api-Version` returns 400 with a plain-text body
  `bad request: error: invalid apiVersion` (not JSON). So the API version header is
  required (value `2026-01-09` used); the two intent headers are not.
- Small-fast model IDs. The Claude Code binary (agent-sdk 0.3.283) honours
  `ANTHROPIC_SMALL_FAST_MODEL` and `ANTHROPIC_DEFAULT_HAIKU_MODEL`; the only Haiku ID it
  embeds is `claude-haiku-4-5` (dated `claude-haiku-4-5-20251001`), which CAPI accepts
  (200). It also embeds older IDs (sonnet-4-0/4-5/4-6, opus-4-0/4-1/4-5/4-6/4-7/4-8,
  opus-5, opus-5-5, sonnet-5, fable-5, fable-5-1). CAPI responses for IDs outside the
  account's enabled set, all HTTP 400 with body `{"error":{"message","code","param":"model","type":"invalid_request_error"}}`:
  `claude-sonnet-4-5` code `model_not_supported`; `claude-opus-5` and `claude-opus-5-5`
  `model_not_supported` (policy-disabled here); `claude-sonnet-4-6` `model_deprecated`
  (message names `claude-sonnet-4.6`); `claude-opus-4-5` `model_not_available_for_integrator`
  ("integrator copilot-4-cli", from the omitted Copilot-Integration-Id). The proxy
  must map or reject Claude Code's default Sonnet/Opus IDs to what `/models` lists, and
  it can serve small-fast requests with `claude-haiku-4-5`. Sonnet 5 and 5.5 were not
  called.
- Error shapes: no 403 or 429 occurred and no rate limit was provoked. Observed
  errors were 400 only: JSON `{"error":{message,code,param,type}}` from CAPI model
  checks, Anthropic-style `{"type":"error","error":{...},"request_id"}` for body
  validation, and plain text for the API version header.

## Not verified

- Opus, Fable and Sonnet were not called (Opus and Fable are policy-disabled for this
  account; Sonnet costs 20 times Haiku 5.5). Findings are for the two Haiku models.
- Streaming with tools, thinking or caching combined was not tried.
- Rate limits, error behaviour on quota exhaustion, 1M context and long-context pricing.
- Behaviour on business or enterprise plans (different API base URL).

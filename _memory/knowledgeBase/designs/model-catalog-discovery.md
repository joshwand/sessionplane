# Model catalog discovery

Status: discovery core implemented in `packages/daemon/src/model-discovery.ts`
(TASK-90). The OpenAI-compatible adapter is implemented (TASK-90.4). Nothing
registers adapters or calls the service yet. The remaining adapters are TASK-90.1,
90.2, 90.3 and 90.5, and the settings-UI model pickers that consume discovered
catalogs are TASK-89.

## Problem

The model IDs in `packages/protocol/src/provider-presets.ts` go stale as providers
release and rename models faster than vsagent ships. A new model is unreachable through
a provider profile until the preset is edited by hand. Discovery lets a profile's
catalog include the provider's current models, with the shipped catalog kept as the
offline default.

The Claude harness's own model list comes from the user's installed `claude` CLI (see
`findClaudeExecutable()` in `runners/claude-sdk.ts`), not from these presets, so it is
outside this design.

## Components

All discovery code lives in the daemon, because `@vsagent/protocol` must stay free of
Node APIs. Protocol contributes only the data types and `withCatalogOverrides()`.

- `CatalogDiscoveryAdapter`: one per provider. Declares which profiles it
  handles (`handles(profile)`), whether it needs a credential, and a `fetch` that returns
  discovered entries `{ id, canonical?, displayName? }`.
- `DiscoveryFetch`: the injectable fetch-like function adapters call, defaulting
  to global `fetch`. The service applies `DISCOVERY_FETCH_TIMEOUT_MS` through an
  `AbortSignal`.
- `ModelDiscoveryService`: holds registered adapters and a cache.
  `resolveCatalog(profile, credential)` returns the profile with discovered entries
  merged in.
- `mergeDiscoveredCatalog(profile, discovered)`: builds the override list under
  the canonical-name policy below and delegates to `withCatalogOverrides()`.

## Caching

Successful results are cached for `DISCOVERY_CACHE_TTL_MS` under a key made of the
adapter name, profile ID, and a SHA-256 fingerprint of the credential (never the raw
value). Rotating a credential therefore refetches right away. Failures are not cached,
so a transient outage does not pin the profile to the shipped catalog for a full TTL.
Concurrent lookups with the same key share one in-flight fetch.

## Failure policy

In each of these cases `resolveCatalog` returns the shipped profile unchanged and never
rejects:

- no adapter handles the profile
- the adapter needs a credential and none is available (the adapter is not called)
- the fetch rejects or times out, or the response is not OK
- the adapter throws, including from `handles()`

Failures go only to an optional injected logger.

## Canonical names for discovered models

Cross-profile fallback (`translateModelId`, `nextFallbackEntry`) matches models by
`canonical`, and `validateProfile()` rejects duplicate canonicals. Policy, approved by
the user:

1. A discovered ID that is already in the shipped catalog keeps the shipped canonical, and
   keeps the shipped display name when there is one.
2. A new ID uses the canonical the adapter declares, but only when the provider's own
   metadata states it (for example OpenRouter's `canonical_slug`). Adapters must not
   derive canonicals by normalizing ID strings.
3. Otherwise, and whenever a declared canonical collides with one another ID already
   uses, the entry gets the profile-scoped canonical `scopedCanonical(profileId, id)`,
   formatted as `<profileId>:<id>`.

A model with a scoped canonical can be picked within its own profile. Fallback skips
any other profile, because no other catalog shares that canonical. It starts failing
over once a shipped preset or a provider-declared canonical names it.

## OpenAI-compatible adapter

`packages/daemon/src/discovery/openai-compatible.ts` covers any server with an OpenAI
`GET /models` list, including LiteLLM proxies, LM Studio, llama.cpp server and vLLM.

- Opt-in is explicit. A profile carries `modelDiscovery: { kind: 'openai-compatible';
  url?: string }`, set in the `vsagent.providerProfiles` settings JSON for a custom
  profile or a preset override. It is validated by `validateProfile` and by the
  extension parser. The adapter never infers compatibility from the URL, the harness
  list or the preset ID. The settings editor has no control for it yet.
- Endpoint: `url` when set. Otherwise the Codex harness endpoint
  (`baseUrlFor(profile, 'codex')`), because that is the profile's OpenAI-shaped route.
  The adapter appends `/models` when that path already ends in a version segment such
  as `/v1` or `/v4`, and `/v1/models` otherwise.
- Credential: optional, because local servers usually need none. A Bearer token is sent
  only when the request origin matches one of the profile's own endpoints, so an
  override `url` on another host never receives the key.
- Parsing: a body without a `data` array is a failure, so the service falls back.
  Entries without a string id are skipped and duplicate ids are dropped. No canonical is
  declared, so every newly discovered model gets a profile-scoped canonical.

## Remaining work

- Provider adapters: TASK-90.1 (OpenRouter), TASK-90.2 (Z.ai spike), TASK-90.3
  (Anthropic), TASK-90.5 (Ollama-native).
- `vsagent.providerProfiles` can be set from workspace settings, and it is not
  restricted under workspace trust. When discovery is wired in, decide whether
  `modelDiscovery` (and profile endpoints generally) should need a trusted workspace.
- Wiring: the service is not yet constructed by the daemon server or exposed over RPC.
  Where the merged catalog reaches the extension's picker and the fallback chain is
  still to be decided with TASK-89.

# Model catalog discovery

The discovery core lives in `packages/daemon/src/model-discovery.ts` (TASK-90).
The daemon constructs it, registers the OpenAI-compatible and OpenRouter adapters, and
exposes them through `models.discover` (TASK-120). The remaining adapters are TASK-90.2,
90.3 and 90.5. Settings host/UI consumers use the detailed RPC under TASK-89.

## Problem

The model IDs in `packages/protocol/src/provider-presets.ts` go stale as providers
release and rename models faster than SessionPlane ships. A new model is unreachable through
a provider profile until the preset is edited by hand. Discovery lets a profile's
catalog include the provider's current models, with the shipped catalog kept as the
offline default.

The Claude harness's own model list comes from the user's installed `claude` CLI (see
`findClaudeExecutable()` in `runners/claude-sdk.ts`), not from these presets, so it is
outside this design.

## Components

All discovery code lives in the daemon, because `@sessionplane/protocol` must stay free of
Node APIs. Protocol contributes only the data types and `withCatalogOverrides()`.

- `CatalogDiscoveryAdapter`: one per provider. Declares which profiles it
  handles (`handles(profile)`), whether it needs a credential, and a `fetch` that returns
  discovered entries `{ id, canonical?, displayName?, contextLength?, pricing? }`.
  Metadata rules are in [model picker](model-picker.md#row-metadata).
- `DiscoveryFetch`: the injectable fetch-like function adapters call, defaulting
  to global `fetch`. The service applies `DISCOVERY_FETCH_TIMEOUT_MS` through an
  `AbortSignal`.
- `ModelDiscoveryService`: holds registered adapters and a cache.
  `resolveCatalog(profile, credential)` returns the profile with discovered entries
  merged in. `resolveCatalogDetailed(profile, credential, refresh)` additionally
  returns `live`, `cached`, `stale` or `fallback` and a safe error code.
- `mergeDiscoveredCatalog(profile, discovered)`: builds the override list under
  the canonical-name policy below and delegates to `withCatalogOverrides()`.

## Caching

Successful results are cached for `DISCOVERY_CACHE_TTL_MS` under a full SHA-256 hash
of the adapter, profile configuration and credential. Endpoint/configuration changes
and credential rotation partition requests. Keys and catalogs remain in daemon
memory. Concurrent lookups share one in-flight request. Explicit refresh bypasses
freshness; a failed refresh retains stale entries but expires freshness so an
ordinary subsequent request retries. Failures do not replace successful cache data.

## Failure policy

Discovery never rejects for normal endpoint failures. Without cached entries it
returns the submitted profile's shipped/manual catalog; with cached entries it serves
a stale merged list. Safe errors distinguish `auth`, `timeout`, `unsupported` and
`unavailable`:

- no adapter handles the profile
- the adapter needs a credential and none is available (the adapter is not called)
- the fetch rejects or times out, or the response is not OK
- the adapter throws, including from `handles()`

The optional logger receives only a fixed error category, never raw errors, URLs or
credentials. A promise deadline bounds discovery even if an adapter ignores abort.

## Settings RPC boundary

`models.discover` accepts a runtime-validated profile, optional credential and refresh
flag. It returns only catalog entries, source and safe error status. A stored key
supplied by the extension takes precedence over ambient daemon credentials; `noAuth`
suppresses credential use. The webview does not construct this request directly.

`models.list` additionally accepts an explicit Claude/Codex provider and refresh flag,
mutually exclusive with a session ID. These settings requests use the unprofiled CLI
fetch/cache and optional source/error fields. Refresh runs the bounded startup-style
model enumeration without a conversational session or prompt. Existing session and
empty-parameter calls retain their runner selection behavior. Settings do not borrow
an arbitrary live runner because even an unprofiled session can have a distinct launch
environment. A failed refresh retains a previously usable list.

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
  url?: string }`, set in the `sessionplane.providerProfiles` settings JSON for a custom
  profile or a preset override. It is validated by `validateProfile` and by the
  extension parser. The adapter never infers compatibility from the URL, the harness
  list or the preset ID. The settings editor exposes this in Advanced fields.
- Endpoint: `url` when set. Otherwise the Codex harness endpoint
  (`baseUrlFor(profile, 'codex')`), because that is the profile's OpenAI-shaped route.
  The adapter appends `/models` when that path already ends in a version segment such
  as `/v1` or `/v4`, and `/v1/models` otherwise.
- Credential: optional, because local servers usually need none. A Bearer token is sent
  only when the request origin matches one of the profile's own endpoints, so an
  override `url` on another host never receives the key.
- Redirects are rejected so an authenticated request cannot forward its key through
  a cross-origin redirect. HTTP 401/403 map to authentication failure; 404/405 map to
  unsupported discovery.
- Parsing: a body without a `data` array is a failure, so the service falls back.
  Entries without a string id are skipped and duplicate ids are dropped. No canonical is
  declared, so every newly discovered model gets a profile-scoped canonical.

## OpenRouter adapter

`discovery/openrouter.ts` reads the public OpenRouter model endpoint without a
credential. It handles profiles only when their effective harness URLs
match the official Claude `/api` and Codex `/api/v1` endpoints and no explicit
`modelDiscovery` adapter is configured. Redirects are rejected. Entries use the
provider's display name and `canonical_slug`; aliases, batch variants and models
explicitly declaring only non-text output are excluded. The shared merge policy preserves shipped/manual
canonical mappings.

## Remaining work

- Provider adapters: TASK-90.2 (Z.ai spike), TASK-90.3
  (Anthropic), TASK-90.5 (Ollama-native).
- Settings discovery refuses workspace-profile requests in untrusted workspaces
  before reading credentials or calling the daemon. User-scope discovery excludes
  workspace overrides.
- Automatic fallback catalog wiring remains separate from settings discovery.

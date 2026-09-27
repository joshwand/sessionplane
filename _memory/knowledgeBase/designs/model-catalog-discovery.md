# Model catalog discovery

Status: discovery core implemented in `packages/daemon/src/model-discovery.ts`
(TASK-90). No provider adapter is implemented and nothing calls the service yet;
adapters are TASK-90.1 to TASK-90.5, and the settings-UI model pickers that consume
discovered catalogs are TASK-89.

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

## Remaining work

- Provider adapters: TASK-90.1 (OpenRouter), TASK-90.2 (Z.ai spike), TASK-90.3
  (Anthropic), TASK-90.4 (OpenAI-compatible servers), TASK-90.5 (Ollama-native).
- Wiring: the service is not yet constructed by the daemon server or exposed over RPC.
  Where the merged catalog reaches the extension's picker and the fallback chain is
  still to be decided with TASK-89.

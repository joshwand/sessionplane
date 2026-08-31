# vsagent

VS Code extension + standalone daemon for managing coding-agent sessions (Claude Code and friends). See `_memory/basicTruths/` for architecture and project context.

## Development

```sh
pnpm install
pnpm build        # builds all packages; extension bundles daemon + webview into dist/
pnpm test
pnpm typecheck
```

## Provider profiles

By default a session uses whatever authentication the Claude or Codex CLI already has locally. A provider profile points a session at an alternate endpoint instead (OpenRouter, Z.ai, the Anthropic API directly, or your own gateway), and can name a fallback chain to switch to when the primary provider returns a quota error.

### Shipped profiles

| id | endpoint | harnesses | key env var | primary / subagent model |
| --- | --- | --- | --- | --- |
| `anthropic` | `https://api.anthropic.com` | claude | `ANTHROPIC_API_KEY` | `claude-opus-5` / `claude-haiku-4-5` |
| `openrouter` | `https://openrouter.ai/api` | claude, codex | `OPENROUTER_API_KEY` | `anthropic/claude-opus-5` / `anthropic/claude-haiku-4.5` |
| `zai` | `https://api.z.ai/api/anthropic` | claude, codex | `ZAI_API_KEY` | `glm-4.6` / `glm-4.5-air` |

The `anthropic` profile serves the Claude harness only, since Anthropic speaks the Messages API and not the OpenAI-compatible wire format Codex needs.

### Setting one up

1. Store the API key: run `vsagent: Set Provider API Key...` from the Command Palette, pick the profile, paste the key. It goes into VS Code SecretStorage keyed by the profile id. Keys never belong in `settings.json`. If the matching environment variable is already exported in your shell, vsagent uses that and you can skip this step; `vsagent: Show Provider Credential Source...` reports which one is in play, and `vsagent: Clear Provider API Key...` removes a stored key.

2. Select the profile for new sessions:

```jsonc
{
  "vsagent.claude.primaryProfile": "openrouter",
  "vsagent.claude.fallbackProfiles": ["anthropic"],
  "vsagent.codex.primaryProfile": "zai",
  "vsagent.codex.fallbackProfiles": []
}
```

Both settings are window-scoped, so a workspace `.vscode/settings.json` can override your user settings per project. Leave `primaryProfile` empty to keep the CLI's own authentication. A profile named for a harness it does not serve is rejected with a warning and the session runs unprofiled.

The profile is bound at session creation and recorded per session, so a restarted session re-resolves the same profile. Changing the setting affects new sessions, not running ones.

### Fallback behaviour

When the active provider returns a quota signal (HTTP 429 or 402, or an Anthropic SDK `rate_limit` / `billing_error` code) the daemon walks `fallbackProfiles` in order and moves the session to the first entry that can serve equivalents of both the primary and subagent models currently in use. Equivalence is by the `canonical` name in each profile's catalog, so a Claude-model session skips `zai` entirely rather than silently substituting GLM for Opus. Other failures, including auth errors and bad requests, do not trigger a switch. If nothing in the chain can serve the models, the session errors out with `provider fallback exhausted ...`.

### Custom profiles

Define your own under `vsagent.providerProfiles`, keyed by id:

```jsonc
{
  "vsagent.providerProfiles": {
    "my-gateway": {
      "displayName": "My Gateway",
      "baseUrl": "https://gateway.example.com/anthropic",
      "harnessBaseUrl": { "codex": "https://gateway.example.com/v1" },
      "harnesses": ["claude", "codex"],
      "credentialEnvVar": "MY_GATEWAY_API_KEY",
      "anthropicCredentialVar": "ANTHROPIC_AUTH_TOKEN",
      "catalog": [
        { "id": "vendor/opus", "canonical": "claude-opus-5", "displayName": "Opus" },
        { "id": "vendor/haiku", "canonical": "claude-haiku-4-5", "displayName": "Haiku" }
      ],
      "primaryModel": "vendor/opus",
      "subagentModel": "vendor/haiku"
    }
  }
}
```

Every field above except `harnessBaseUrl` and `anthropicCredentialVar` is required for a custom profile; an incomplete one is dropped with a warning. `primaryModel` and `subagentModel` must both appear in `catalog`, and catalog `id` and `canonical` values must be unique within the profile. Use `harnessBaseUrl` when a provider serves the two wire formats at different paths: Claude Code appends `/v1/messages` to `baseUrl` itself, while Codex wants the OpenAI-compatible root. `anthropicCredentialVar` chooses between sending the key as `ANTHROPIC_API_KEY` (api-key header) or `ANTHROPIC_AUTH_TOKEN` (bearer, the default, and what most third-party endpoints want).

The same key can override a shipped profile: give an entry the id `anthropic`, `openrouter`, or `zai` and supply only `catalog`, `primaryModel`, or `subagentModel`. Catalog entries merge by id; the other fields replace. An invalid override leaves the shipped profile untouched.

## Releasing

Releases are tag-driven. The version comes from the tag; package.json versions in the repo stay at 0.0.1 and are stamped in CI.

```sh
git tag v0.1.0
git push origin v0.1.0
```

The `Release` workflow (`.github/workflows/release.yml`) then typechecks, tests, builds, packages the extension as a self-contained VSIX (`vsce package --no-dependencies`; the daemon and webview bundles are inside), and attaches it to a GitHub Release.

To build a VSIX locally without releasing:

```sh
pnpm build && pnpm --filter vsagent package
```

## Installing on another machine

Requires VS Code and an authenticated `gh`; nothing else (the daemon runs on VS Code's own node).

```sh
gh release download -R joshwand/vsagent --pattern '*.vsix' -O /tmp/vsagent.vsix --clobber
code --install-extension /tmp/vsagent.vsix
```

Or run `scripts/install.sh` from a clone. VSIX installs do not auto-update; rerun the same commands to update.

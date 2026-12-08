# Provider profiles

By default a session uses whatever authentication the Claude or Codex CLI already has locally. A provider profile points a session at an alternate endpoint instead (OpenRouter, Z.ai, the Anthropic API directly, or your own gateway), and can name a fallback chain to switch to when the primary provider returns a quota error.

## Shipped profiles

| id | endpoint | harnesses | key env var | primary / subagent model |
| --- | --- | --- | --- | --- |
| `anthropic` | `https://api.anthropic.com` | claude | `ANTHROPIC_API_KEY` | `claude-opus-5` / `claude-haiku-4-5` |
| `openrouter` | `https://openrouter.ai/api` | claude, codex | `OPENROUTER_API_KEY` | `anthropic/claude-opus-5` / `anthropic/claude-haiku-4.5` |
| `zai` | `https://api.z.ai/api/anthropic` | claude, codex | `ZAI_API_KEY` | `glm-4.6` / `glm-4.5-air` |

The `anthropic` profile serves the Claude harness only, since Anthropic speaks the Messages API and not the OpenAI-compatible wire format Codex needs.

A fourth profile, `github-copilot` ("GitHub Copilot (unofficial)"), runs Claude Code sessions on GitHub Copilot inference billed to your Copilot plan. It is off until you turn it on; see [Claude Code: GitHub Copilot inference (unofficial)](#claude-code-github-copilot-inference-unofficial).

## Setting one up

1. Store the API key: run `SessionPlane: Set Provider API Key...` from the Command Palette, pick the profile, paste the key. It goes into VS Code SecretStorage keyed by the profile id. Keys never belong in `settings.json`. If the matching environment variable is already exported in your shell, SessionPlane uses that and you can skip this step; `SessionPlane: Show Provider Credential Source...` reports which one is in play, and `SessionPlane: Clear Provider API Key...` removes a stored key.

2. Select the profile for new sessions:

```jsonc
{
  "sessionplane.claude.primaryProfile": "openrouter",
  "sessionplane.claude.fallbackProfiles": ["anthropic"],
  "sessionplane.codex.primaryProfile": "zai",
  "sessionplane.codex.fallbackProfiles": []
}
```

Both settings are window-scoped, so a workspace `.vscode/settings.json` can override your user settings per project. Leave `primaryProfile` empty to keep the CLI's own authentication. The new-session picker opens on the CLI-auth row; press Enter there to use local CLI auth, or explicitly choose a profile row to use its endpoint. A profile named for a harness it does not serve is rejected with a warning and the session runs unprofiled.

The profile is bound at session creation and recorded per session, so a restarted session re-resolves the same profile. Changing the setting affects new sessions, not running ones.

## Claude Code: GitHub Copilot inference (unofficial)

The `github-copilot` profile keeps the Claude agent (its tools, transcripts and permissions) and sends the model requests to GitHub Copilot instead of Anthropic, so the turns are billed to your Copilot plan. You need a GitHub account with Copilot. No Anthropic key is involved.

**Risk.** SessionPlane reaches Copilot through an endpoint GitHub has not documented for third-party tools. GitHub has not approved this use and could change the endpoint or restrict accounts that use it. Every request counts against your Copilot credits. Use it at your own risk. SessionPlane shows this notice the first time you select the profile and stores your acceptance with a notice version, so it asks again if the wording changes. The profile keeps the "(unofficial)" label wherever its name appears, including the session header and the profile picker.

**Turning it on.**

1. Set `sessionplane.copilotInference.enabled` to `true` and run `SessionPlane: Restart Daemon` so the daemon picks it up. The setting is machine-scoped: a workspace cannot turn it on for you, and the profile is offered only in trusted workspaces.
2. Choose "GitHub Copilot (unofficial)" in New Session with Provider, or set `"sessionplane.claude.primaryProfile": "github-copilot"`. Accept the risk notice.
3. Sign in to GitHub when VS Code asks. `SessionPlane: Sign In to GitHub for Copilot (unofficial)` repeats this step.

**Where the GitHub token comes from.** `sessionplane.copilotInference.tokenSource` chooses one source and SessionPlane never falls back to the other, because they can be different accounts:

| Value | Behaviour |
| --- | --- |
| `vscode` (default) | VS Code's GitHub sign-in, with the `read:user` and `user:email` scopes. VS Code asks for your consent and owns the stored session. |
| `gh` | The GitHub CLI's token from `gh auth token`. It usually carries broader scopes (such as `repo` and `workflow`) than this feature needs. |

The token stays in the daemon's memory. It is not written to disk, to settings, or to the Claude process's environment; Claude only sees a loopback address and a per-session credential that stops working when the session ends.

**Models.** Claude Code's built-in default model names do not all exist on Copilot, so each Claude Code model slot is set from the Copilot model list. The model pickers (in the composer and on the settings screen) list the Claude models Copilot reports for your account. Models that your plan or policy disables appear greyed out with "Disabled by your Copilot plan or policy" and cannot be chosen. Models that Copilot only offers to registered integrators are refused with `model_not_available_for_integrator`; SessionPlane greys out such a model after its first refusal, until your GitHub token changes or the daemon restarts.

**Model slots.** The settings screen offers each slot (Opus, Sonnet, Haiku and background) as a choice of the enabled models, Default (the first enabled model of that family) or Other (a custom model ID). Background requests (titles, summaries) use the background slot, which by default is the Haiku model, or the primary model when no Haiku model is enabled. If a saved slot names a model that is disabled or refused, the daemon uses the first enabled model of that family instead and logs the substitution.

**Prices.** Prices come from Copilot's model list, in GitHub AI Credits per million tokens, and are shown with the USD equivalent at $0.01 per credit, for example "$1 / $5 per M (100 / 500 credits)" for input and output. Cache writes are billed at 1.25 times the input price.

**Session spend.** For turns on this profile, SessionPlane shows Copilot credits beside the spend chip in the composer and the session header; the tooltip gives the request and token counts. The USD figure is credits x $0.01, not Claude Code's estimate at Anthropic prices. A session that switched profiles shows the sum across profiles. The daemon saves the credit totals, so they survive daemon restarts.

**When something is wrong.** SessionPlane checks before a session starts and tells you what to do instead of starting a turn that would fail:

| Message says | Meaning and fix |
| --- | --- |
| The profile is turned off, or the daemon has no Copilot support | Turn on `sessionplane.copilotInference.enabled`, then run `SessionPlane: Restart Daemon`. |
| Sign in to GitHub | No GitHub session (or gh login), including when the sign-in prompt was cancelled. Run the sign-in command, or `gh auth login` for the `gh` source. |
| The gh CLI was not found, did not answer in time, or failed | Install `gh` and run `gh auth login`, try again, or set `tokenSource` to `vscode`. |
| The daemon rejected the GitHub credential as malformed | Sign in again; report a bug if it repeats. |
| The daemon is not connected yet | Wait a moment and try again. |
| The account has no Copilot plan | The signed-in account is not entitled to Copilot. Sign in with another account or switch `tokenSource`. |
| The Copilot API could not be reached | Check your network and try again. Behind TLS inspection (a corporate proxy that re-signs HTTPS), the daemon needs the corporate root certificate; it trusts the operating system certificate store by default (`NODE_USE_SYSTEM_CA`), and a value you set yourself, including `0`, is kept. `daemon.log` records the specific cause, such as `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, `ENOTFOUND` or `TimeoutError`. |

The Copilot profile is never used as a quota fallback target.

## Session and profile environment

Use `sessionplane.env` for non-secret variables on sessions started from a window or an open workspace folder. `sessionplane.envSecrets` maps a variable name to a SecretStorage reference; it contains references only, never the secret values.

```jsonc
{
  "sessionplane.env": {
    "HTTPS_PROXY": "http://proxy.example:8080",
    "APP_REGION": "us-east-1"
  },
  "sessionplane.envSecrets": {
    "PROXY_TOKEN": "project-proxy-token"
  }
}
```

Run `SessionPlane: Set Environment Secret...`, enter `project-proxy-token`, then enter its value. `SessionPlane: Clear Environment Secret...` removes that stored value. A missing or malformed reference fails the launch before an agent starts; the error names the variable/reference problem, never its value.

Profiles can add their own plain variables and secret references in the same way:

```jsonc
{
  "sessionplane.providerProfiles": {
    "openrouter": {
      "env": { "GATEWAY_REGION": "us-east-1" },
      "envSecrets": { "GATEWAY_ROUTING_TOKEN": "gateway-routing-token" }
    }
  }
}
```

The runner sees values in this order: its ambient environment, cwd-scoped `sessionplane.env`/`envSecrets`, profile `env`/`envSecrets`, then variables SessionPlane derives for the selected profile (endpoint, credential, and harness settings). Derived profile variables win deliberately, so a settings map cannot accidentally redirect an authenticated endpoint. Changes apply when a runner starts or resumes, never to an already-running process. Folder settings apply only when the session directory is inside a folder already open in VS Code; SessionPlane does not read settings from an arbitrary cloned directory.

## Fallback behaviour

When the active provider returns a quota signal (HTTP 429 or 402, or an Anthropic SDK `rate_limit` / `billing_error` code) the daemon walks `fallbackProfiles` in order and moves the session to the first entry that can serve equivalents of both the primary and subagent models currently in use. Equivalence is by the `canonical` name in each profile's catalog, so a Claude-model session skips `zai` entirely rather than silently substituting GLM for Opus. Other failures, including auth errors and bad requests, do not trigger a switch. If nothing in the chain can serve the models, the session errors out with `provider fallback exhausted ...`.

## Custom profiles

Define your own under `sessionplane.providerProfiles`, keyed by id:

```jsonc
{
  "sessionplane.providerProfiles": {
    "my-gateway": {
      "displayName": "My Gateway",
      "baseUrl": "https://gateway.example.com/anthropic",
      "harnessBaseUrl": { "codex": "https://gateway.example.com/v1" },
      "harnesses": ["claude", "codex"],
      "credentialEnvVar": "MY_GATEWAY_API_KEY",
      "anthropicCredentialVar": "ANTHROPIC_AUTH_TOKEN",
      "env": { "GATEWAY_REGION": "us-east-1" },
      "envSecrets": { "GATEWAY_ROUTING_TOKEN": "gateway-routing-token" },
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

Every field above except `harnessBaseUrl`, `anthropicCredentialVar`, `env`, and `envSecrets` is required for a custom profile; an incomplete one is dropped with a warning. `primaryModel` and `subagentModel` must both appear in `catalog`, and catalog `id` and `canonical` values must be unique within the profile. Use `harnessBaseUrl` when a provider serves the two wire formats at different paths: Claude Code appends `/v1/messages` to `baseUrl` itself, while Codex wants the OpenAI-compatible root. `anthropicCredentialVar` chooses between sending the key as `ANTHROPIC_API_KEY` (api-key header) or `ANTHROPIC_AUTH_TOKEN` (bearer, the default, and what most third-party endpoints want).

The same key can override a shipped profile: give an entry the id `anthropic`, `openrouter`, or `zai` and supply only `catalog`, `primaryModel`, or `subagentModel`. Catalog entries merge by id; the other fields replace. An invalid override leaves the shipped profile untouched.

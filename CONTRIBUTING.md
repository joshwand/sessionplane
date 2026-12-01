# Contributing to SessionPlane

SessionPlane is a pnpm monorepo containing a VS Code extension, a local daemon, and a webview UI.

## Prerequisites

- Node.js. `.tool-versions` pins 25.2.1 for local development; the release workflow builds on Node 22. No `engines` field is declared.
- pnpm 11.21.0, as set by the `packageManager` field in `package.json` (use Corepack or install that version).
- VS Code 1.95 or newer (`engines.vscode` in `packages/extension/package.json`).

## Setup

```sh
pnpm install
```

## Build and typecheck

```sh
pnpm build        # builds every package; the extension bundles the daemon and webview into dist/
pnpm typecheck    # tsc -b over protocol, session-view, transcript and extension
pnpm watch        # rebuilds packages in watch mode
```

## Tests

While editing, run the narrowest test that can fail:

```sh
pnpm --filter @sessionplane/webview exec vitest run test/<file>.test.ts
```

Run the whole workspace once before opening a pull request:

```sh
pnpm test         # same as pnpm -r test
```

Some extension packaging tests assert against a built `packages/extension/dist`, so run `pnpm build` first on a fresh clone.

## Running the extension

Open the repo in VS Code and use the launch configurations in `.vscode/launch.json`:

- `Run Extension` starts an Extension Development Host with the extension loaded from `packages/extension`.
- `Run Extension (isolated)` does the same with all other extensions disabled.
- `Run Extension (with build)` runs the `build` task from `.vscode/tasks.json` first.

The Extension Development Host loads `packages/extension/dist`, so build before launching (or use the "with build" configuration).

## Packaging a VSIX

```sh
pnpm build && pnpm --filter sessionplane package
```

Packaging regenerates `THIRD_PARTY_NOTICES.md` from the built source maps (`scripts/third-party-notices.mjs`) and copies it into `packages/extension` for the VSIX (that copy is git-ignored). When dependencies change, refresh the committed root copy with `node scripts/third-party-notices.mjs` after `pnpm build`.

The VSIX is written to `packages/extension/` and is self-contained (`vsce package --no-dependencies`). To build, package and install it into your own VS Code in one step, run `pnpm install:local` (needs the `code` CLI on PATH, or set `CODE_BIN`). `*.vsix` files are git-ignored. `scripts/install.sh` instead installs the latest released VSIX using an authenticated `gh` and the `code` CLI.

## Releasing

Releases are cut from a clean checkout:

```sh
pnpm release:patch
# or: pnpm release:minor
# or: pnpm release:major
```

`scripts/release.mjs` refuses to run on a dirty working tree (changes under `.backlog` and `_memory` are ignored). It runs typecheck, build and test, bumps the version in the root and `packages/extension` `package.json`, commits as `vX.Y.Z`, tags it, and pushes the commit and tag to `origin`.

Pushing a `v*` tag triggers `.github/workflows/release.yml`, which repeats typecheck, build and test, stamps the version from the tag, packages the VSIX, and attaches it to a GitHub Release with generated notes.

## Package layout

| Package | Role |
| --- | --- |
| `packages/protocol` | Shared contracts: domain types, RPC methods, events, provider catalogs |
| `packages/transcript` | Read-only reader and reducer for Claude Code transcripts under `~/.claude` |
| `packages/session-view` | Session grouping and presentation helpers shared by extension and webview |
| `packages/daemon` | Local daemon that hosts Claude and Codex sessions |
| `packages/webview` | React webview UI |
| `packages/extension` | VS Code extension; bundles the daemon and webview |

See [_memory/basicTruths/repoStructure.md](_memory/basicTruths/repoStructure.md) for more detail.

## Screenshots

The README images in `docs/images/` are generated; see [docs/screenshots.md](docs/screenshots.md) to regenerate them.

## Troubleshooting

SessionPlane launches the agent CLIs already installed on your machine.

- Claude Code: the daemon runs `/bin/sh -lc 'command -v claude'`, so `claude` must be on the `PATH` of your login shell. Set `SESSIONPLANE_CLAUDE_EXECUTABLE` to the full path of a binary to override the lookup.
- Codex: the daemon finds `codex` on `PATH`. Set `SESSIONPLANE_CODEX_EXECUTABLE` to the full path of a binary to override it. Without Codex, only Claude sessions are available.
- Environment variables must be visible to the process that starts the daemon, which is VS Code. Restart the daemon with the `SessionPlane: Restart Daemon` command after changing them.

## AI-agent contributors

Coding agents working in this repo follow [AGENTS.md](AGENTS.md), including its Backlog.md task workflow (`.backlog/`, driven through the `backlog` CLI).

## Pull requests

Keep changes focused, run `pnpm typecheck` and `pnpm test`, and fill in the pull request template. Report security problems privately as described in [SECURITY.md](SECURITY.md), not in public issues.

# vsagent

VS Code extension + standalone daemon for managing coding-agent sessions (Claude Code and friends). See `_memory/basicTruths/` for architecture and project context.

## Development

```sh
pnpm install
pnpm build        # builds all packages; extension bundles daemon + webview into dist/
pnpm test
pnpm typecheck
```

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

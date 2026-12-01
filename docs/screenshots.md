# Regenerating the README screenshots

The images in `docs/images/` (`sidebar.png`, `chat.png`, `settings.png`, `permission.png`) are produced by scripts in `scripts/screenshots/`. They run a scratch copy of VS Code with its own profile, home directory and SessionPlane daemon over demo projects, so your real VS Code, sessions and daemon are never touched.

## Prerequisites

- VS Code installed at `/Applications/Visual Studio Code.app` (macOS).
- `pnpm install` run once.
- `ANTHROPIC_API_KEY` in `~/.apikeys`, only for recording demo sessions and for `--live`. A plain capture needs no key.

## Commands

```sh
pnpm screenshots:sessions [--refresh]
pnpm screenshots:capture [--only sidebar,chat] [--skip-build]
pnpm screenshots:capture:live
```

- `screenshots:sessions` records the demo sessions (three small projects under `/tmp/sessionplane-shots`) with Claude Haiku. Recorded sessions are cached, so it does nothing after the first run; `--refresh` records them again.
- `screenshots:capture` builds and installs the extension, launches the scratch VS Code, takes the sidebar, chat and settings shots, and publishes all shots to `docs/images/`. It reuses the cached demo sessions and the existing permission shot. `--skip-build` reuses the last `.vsix`; `--only` limits the steps.
- `screenshots:capture:live` also runs the permission step, which starts a real Haiku session that asks to run a command and is then denied. Use it when the permission card changes.

## Cost

Capturing is free. Recording demo sessions and `--live` call the Anthropic API with Haiku; recording all seven demo sessions cost about $0.013, and a live run is one short session.

## Output

Raw shots go to `/tmp/sessionplane-shots/out/<step>.png`. The final step writes a size-optimized copy of each to `docs/images/<step>.png` and prints the sizes before and after. Review the images and commit the changes in `docs/images/`.

## Privacy checks

- Before each shot, the visible text of the VS Code window and every webview is checked for your home path, your username and the `sk-ant` key prefix. A match stops the run and nothing is written for that step or published. The message names the step and the kind of match, never the matched text.
- After the demo sessions are recorded and after a live run, every file under `/tmp/sessionplane-shots` is checked for the same strings. Live shots are published only if this passes, and the session files the live run created are removed.

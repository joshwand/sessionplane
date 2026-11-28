# vsagent

A command center for your coding-agent harnesses: the agent CLIs such as Claude Code and Codex. vsagent shows every session on your machine in one place, whether you started it in a terminal or in vsagent, from your first session to the one running now. You can resume, start, watch and approve them from one interface.

vsagent works with whatever authentication and LLM gateway each harness already uses, including a company proxy or an on-prem endpoint. It needs no vsagent account and works with more than one agent vendor.

Today vsagent runs inside VS Code, with agents running on your own machine. Web and phone clients, agents on remote machines, and self-hosted deployments are planned; see [Where this is going](#where-this-is-going).

## When to use vsagent

vsagent fits if you:

- run Claude Code, Codex or both, and want all their sessions, past and present, in one searchable place, including the ones you started in a terminal;
- route agents through your own gateway, an on-prem model endpoint, or a mix of providers, and need every session to use that setup;
- want agents to keep working after you close the editor, and to pick them up again later;
- want one workflow that survives switching agent vendors.

It is not a fit yet if you:

- need to manage agents from a phone or browser today;
- run agents in the cloud or on remote machines;
- use a harness other than Claude Code or Codex.

## Features

- Session discovery, history and search: the Sessions view lists Claude Code and Codex sessions from every project, with filtering, transcript search, pinning, archiving and read/unread marks.
- Sessions keep running in the local daemon after you close VS Code, and you can reattach later.
- Live status for each session, with permission requests approved or denied inline.
- A chat panel per session with streaming output, plan review and slash-command and `@`-file completion.
- File diffs of what an agent edited, and a command to attach the current editor selection to a chat (Claude sessions only).
- Git worktree commands to list, merge and remove the worktrees your sessions use, from the Sessions view context menu.
- Provider profiles that send a session through OpenRouter, Z.ai, the Anthropic API or your own gateway, with optional fallback when a provider returns a quota error. See [docs/providers.md](docs/providers.md).
- Slash commands: Claude sessions get the full set; Codex sessions support `/compact` and `/rename`.

## Status and requirements

vsagent is pre-1.0 (currently 0.5.0), so expect breaking changes between releases. macOS and Linux are supported, and Windows through WSL; native Windows is untested. You need VS Code 1.95 or newer, and Claude Code and/or the Codex CLI installed and signed in.

## Install

1. Download the `.vsix` file from the [GitHub Releases page](https://github.com/joshwand/vsagent/releases) in a browser. No GitHub account is needed.
2. In VS Code, run `Extensions: Install from VSIX...` from the Command Palette and choose the file.
3. Confirm that the Agent Sessions icon appears in the Activity Bar.

To update, install the newer VSIX the same way.

## Quick start

1. Click the Agent Sessions icon in the Activity Bar to open the Sessions view. Your existing Claude Code and Codex sessions appear automatically.
2. Click a session to open it. A single click opens a preview tab that the next click replaces. Double-click the row, or type in the composer, to keep the tab open.
3. Run `vsagent: New Session` from the Command Palette to start a new one. It asks for a folder, then, in a git repository, whether to work in the main checkout or a worktree, then which agent to use.

## Privacy

Everything runs on your machine. vsagent has no service of its own, no telemetry and no update checks. It reads Claude Code and Codex session data and does not write to `~/.claude`. A local daemon keeps sessions running after the editor closes. See [SECURITY.md](SECURITY.md) for the daemon token, file permissions, network requests and threat model.

## Where this is going

- Web and phone clients for the same sessions
- Agents on remote machines, and self-hosted deployments
- More harnesses
- A board that orders your agents by which one needs you next

## License

MIT

## Links

- [docs/providers.md](docs/providers.md): provider profiles, credentials and fallback.
- [CONTRIBUTING.md](CONTRIBUTING.md): building, testing and releasing, plus [troubleshooting](CONTRIBUTING.md#troubleshooting).
- [SECURITY.md](SECURITY.md): reporting vulnerabilities and the local threat model.
- [GitHub Issues](https://github.com/joshwand/vsagent/issues): bugs and requests.

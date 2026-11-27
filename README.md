# vsagent

vsagent is a VS Code extension for managing Claude Code and Codex CLI coding sessions. It lists every session on your machine in one sidebar, lets you resume or start sessions in a chat panel, and keeps sessions running in a local background daemon after you close the editor.

## Features

- A sidebar (Agent Sessions > Sessions) listing Claude Code and Codex sessions across all projects, with filtering, transcript search, pinning, archiving and read/unread marks.
- A chat panel per session with streaming output, inline permission prompts, plan review, a composer with slash-command and `@`-file completion, and a permission mode setting (`default`, `acceptEdits`, `plan`, `bypassPermissions`).
- Diffs of the files an agent edited, based on Claude Code's own pre-edit backups.
- Sessions that keep running in a detached local daemon after VS Code quits.
- Git worktree commands to list, merge and remove the worktrees used by sessions.
- Provider profiles that point a session at OpenRouter, Z.ai, the Anthropic API or your own gateway, with optional fallback when a provider returns a quota error. See [docs/providers.md](docs/providers.md).
- A command to attach the current editor selection to a chat, and a settings panel for session defaults.

## Requirements

- VS Code 1.95 or newer.
- Claude Code and/or the Codex CLI, installed and signed in. vsagent launches the CLIs you already have rather than bundling them. It finds `claude` through your login shell's `PATH` and `codex` through `PATH`; set `VSAGENT_CLAUDE_EXECUTABLE` or `VSAGENT_CODEX_EXECUTABLE` to point at a specific binary. Codex is optional; without it only Claude sessions are available.

## Install

vsagent is distributed as a VSIX file on the [GitHub Releases page](https://github.com/joshwand/vsagent/releases). It is not on the VS Code Marketplace.

1. Download the `.vsix` file from the latest release in your browser. No GitHub account is needed.
2. In VS Code, open the Command Palette and run `Extensions: Install from VSIX...`, then choose the file. Or run `code --install-extension <file>.vsix` from a terminal.
3. Reload VS Code if prompted.

VSIX installs do not update automatically. To update, download the newer VSIX and install it the same way.

## Quick start

1. Click the Agent Sessions icon in the Activity Bar to open the Sessions view.
2. To resume a session, click it in the list. Existing Claude Code and Codex sessions from your machine appear automatically. A chat panel opens with the transcript and you can continue the conversation.
3. To start a new one, run `vsagent: New Session` from the Command Palette, or use `New Session Here` on a project in the sidebar, and pick the Claude or Codex agent when prompted. `vsagent: New Session with Provider...` lets you pick a provider profile for the new session, and `vsagent: New Session in Another Workspace...` starts one in a different workspace.
4. Type in the composer and send. Permission requests appear in the chat for you to approve or deny.

## Privacy and data handling

vsagent runs on your machine and has no server of its own. Its own network requests are limited to fetching model lists from the provider profiles you configure and loading chat images from hosts you allow in `vsagent.remoteImageHosts`; the agent CLIs it launches talk to their providers as they normally do. Details are in [SECURITY.md](SECURITY.md).

- Claude Code data: vsagent reads session transcripts and related files under `~/.claude` and does not write to that directory. The `claude` CLI that vsagent launches writes there as it normally does.
- Codex data: Codex sessions are read through the `codex` CLI, which uses its own `~/.codex` directory.
- Local daemon: sessions are hosted by a daemon that listens on `127.0.0.1` only, on an OS-assigned port. Connections require a random bearer token generated when the daemon starts.
- Daemon state: the port, process id and token are stored in `~/.vsagent/daemon.json`, written with file mode `0600`, alongside other vsagent state in `~/.vsagent`. Anyone who can read that file as your user can drive the daemon.
- Sessions outlive the editor: the daemon is started detached, so running sessions continue after VS Code quits. It exits after 45 minutes with no connected client and no running work.
- Credentials: provider API keys and environment secrets are kept in VS Code SecretStorage, not in `settings.json`.
- Agents run with your user's privileges, subject to the permission mode of each session.

## More documentation

- [docs/providers.md](docs/providers.md): provider profiles, credentials, environment variables and fallback.
- [CONTRIBUTING.md](CONTRIBUTING.md): building, testing, packaging and releasing.
- [SECURITY.md](SECURITY.md): reporting vulnerabilities and the local threat model.

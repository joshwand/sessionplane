# SessionPlane

A command center for your coding-agent harnesses, such as Claude Code and Codex. Each session gets a full chat interface inside your IDE, where you start, resume and steer agents, approve their requests, and review their edits. Every session on your machine is in one place, including the ones you started in a terminal, so you can pick any of them up and keep going.

<img src="docs/images/hero.png" width="1440" alt="The VS Code window with the SessionPlane Sessions view on the left, listing sessions for three projects, and a chat on the right showing Read tool calls and an expanded diff of a Python file">

SessionPlane works with multiple authentication and LLM gateway options, such as a company proxy or an on-prem endpoint.

Today SessionPlane runs inside VS Code, with agents running on your own machine. In the future we plan to add web and phone clients, agents on remote machines, and self-hosted deployments; see [Where this is going](#where-this-is-going).

## When to use SessionPlane

SessionPlane fits if you:

- want to run and talk to your agents in a full chat interface inside your editor;
- run one or more supported harnesses, and want all their sessions, past and present, in one searchable place, including the ones you started in a terminal;
- route agents through your own gateway, an on-prem model endpoint, or a mix of providers;
- want agents to keep working after you close the editor, and to pick them up again later;
- want to keep the same workflow when you switch agent vendors.

It is not a fit **yet** if you:

- need to manage agents from a phone or browser today;
- run agents in the cloud or on remote machines;
- use a harness that is not in the [supported list](#supported-harnesses).

## Features

- A full chat panel for every session: streaming output, thinking and tool calls, plan review, inline permission approval, switching permission mode mid-session, and slash-command and `@`-file completion.
- Each subagent a session launches appears in the chat as its own card, with live status, token use and its full transcript. The Sessions view shows each session's running tasks.
- Start new sessions in any project, in the main checkout or a fresh worktree, with the agent and provider you choose.
- Resume any past session, including ones started in a terminal, and continue where it left off.
- Sessions keep running in the local daemon after you close VS Code; reopen them later.
- The Sessions view lists every session from every project, with live status (running, needs you, idle) and full-text transcript search.
- File diffs of an agent's edits.
- Attach the current editor selection to a chat.
- Git worktree commands to list, merge and remove session worktrees, from the Sessions view context menu.
- Provider profiles that send a session through OpenRouter, Z.ai, the Anthropic API or your own gateway, with optional fallback on quota errors. See [docs/providers.md](docs/providers.md).

Some features depend on the harness; see [Supported harnesses](#supported-harnesses).

The Sessions view groups every session by project, with its status, branch and changed-line count:

<img src="docs/images/sidebar.png" width="520" alt="The Sessions view in the sidebar, listing sessions grouped by project and day with their status, branch, diff size and context use">

A session opens as a chat with its tool calls and an expandable diff for each file the agent edited:

<img src="docs/images/chat.png" width="864" alt="A chat for a session that edited a Python file: Read tool calls, an expanded diff with added and removed lines, and a collapsed second diff">

The Settings page sets session defaults and manages provider profiles:

<img src="docs/images/settings.png" width="864" alt="The SessionPlane Settings page showing session defaults for Claude and Codex and a list of provider profiles">

## Supported harnesses

| Harness | History and resume | New sessions | Live chat | Approvals | Plan review | Subagents | File diffs | Attach selection | Slash commands | Fork |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Codex CLI | Yes | Yes | Yes | Yes | Partial [^plan] | Yes | No | No | Partial [^slash] | No |

Planned: Pi, Antigravity.

Model switching, provider profiles and worktrees work for both implemented harnesses. History and resume include sessions started in a terminal.

[^plan]: Plan output is shown in the chat, but there is no approve-or-revise plan card.
[^slash]: Only `/compact` and `/rename` are supported.

## Status and requirements

SessionPlane is pre-1.0 (currently 0.5.0), so expect breaking changes between releases. macOS and Linux are supported, and Windows through WSL; native Windows is untested. You need VS Code 1.95 or newer, and at least one supported harness installed and signed in.

## Install

1. Download the `.vsix` file from the [GitHub Releases page](https://github.com/joshwand/sessionplane/releases) in a browser. No GitHub account is needed.
2. In VS Code, run `Extensions: Install from VSIX...` from the Command Palette and choose the file.
3. Confirm that the Agent Sessions icon appears in the Activity Bar.

To update, install the newer VSIX the same way.

## Quick start

1. Click the Agent Sessions icon in the Activity Bar to open the Sessions view. Your existing sessions appear automatically.
2. Click a session to open it. A single click opens a preview tab that the next click replaces. Double-click the row, or type in the composer, to keep the tab open.
3. Run `SessionPlane: New Session` from the Command Palette to start a new one. It asks for a folder, then, in a git repository, whether to work in the main checkout or a worktree, then which agent to use.
4. Type in the composer and send. Permission requests appear in the chat for you to approve or deny.

<img src="docs/images/permission.png" width="864" alt="A chat with a permission card above the composer: the agent asks to run a Bash command, with Allow and Deny buttons">

## Privacy

Everything runs on your machine. SessionPlane has no service of its own and sends no telemetry or update checks. It reads each harness's session data; any changes to that data are made by the harness itself. A local daemon keeps sessions running after the editor closes. See [SECURITY.md](SECURITY.md) for the daemon token, file permissions, network requests and threat model.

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
- [GitHub Issues](https://github.com/joshwand/sessionplane/issues): bugs and requests.

# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub Security Advisories: open the repository's Security tab and choose "Report a vulnerability". Please do not file public issues for security problems. Strip transcript content, file paths and credentials from anything you attach.

## Local threat model

SessionPlane runs entirely on your machine. As implemented:

- The daemon listens on `127.0.0.1` only, on an OS-assigned port. WebSocket upgrades require a bearer token (an `Authorization: Bearer` header, or a `token` query parameter); other upgrades get HTTP 401. The only unauthenticated HTTP endpoint is `/healthz`, which returns the daemon version and build id.
- The token is a random 32-byte value generated at daemon start. It is stored with the port and pid in `~/.sessionplane/daemon.json`, written with file mode `0600`. Anyone who can read that file as your user can drive the daemon, so the boundary is your OS user account. The daemon does not defend against other processes running as you.
- The daemon reads Claude Code state under `~/.claude` (session transcripts, file-history backups, commands and skills, settings) and Codex state; its own state lives under `~/.sessionplane`. The `claude` and `codex` CLIs that the daemon launches write to their own directories as they normally do.
- Provider API keys and environment secrets are stored in VS Code SecretStorage. Settings such as `sessionplane.envSecrets` hold references only, never values; keys do not belong in `settings.json`.
- The daemon is started detached and outlives VS Code. It exits after 45 minutes with no connected client and no running work (`IDLE_EXIT_MS`), and a running or permission-blocked turn keeps it alive longer. Sessions can therefore continue after VS Code quits.
- Agent sessions run with your user's privileges, as Claude Code and Codex do, subject to the permission mode you choose for each session.

- Network requests made by SessionPlane itself: model-list requests go to the endpoint configured on a provider profile and carry that profile's API key. Chat images are loaded from remote hosts only when the host is listed in `sessionplane.remoteImageHosts`. Image URLs attached to a Claude message are fetched by Anthropic, not by SessionPlane. The agent CLIs talk to their providers as they normally do.
- File permissions: only `daemon.json` is written with mode `0600`. The `~/.sessionplane` directory and its other files (logs, read state and similar) are created with your default umask.
- Claude sessions load the user, project and local Claude Code settings for the session's working directory, including the repository's `.claude` settings and any hooks defined there. Opening a session in an untrusted repository runs that repository's hooks with your privileges.

Reports about these boundaries, such as token exposure, access from other hosts, or secrets leaking into settings or logs, are in scope.

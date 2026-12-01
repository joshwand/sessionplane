# CC CLI visibility of SDK-created sessions (verified 2026-08-10, CC v2.1.227, SDK 0.3.226)

SessionPlane-created sessions do not appear in the Claude Code CLI, and we are leaving it that way. Policy: do not spoof the entrypoint; SessionPlane's own UI is the surface for these sessions.

## Findings, all verified empirically

- The `/resume` / `claude --resume` picker scans the project's transcript dir but filters out any session whose transcript lines carry `entrypoint` in `new Set(["sdk-cli","sdk-ts","sdk-py"])` (decompiled from the 2.1.227 binary; internal debug log: `filtered from /resume: entrypoint=sdk-ts`). The filter is skipped when the picker process itself runs with an SDK entrypoint (`CLAUDE_CODE_ENTRYPOINT` env). The same enrichment step also filters `isSidechain`, `teamName` (team sessions), `sessionKind` daemon/daemon-worker, and `/loop` sessions.
- Every session started through the Agent SDK records `entrypoint: "sdk-ts"`, `promptSource: "sdk"` on its user lines because the SDK sets `CLAUDE_CODE_ENTRYPOINT=sdk-ts` on the spawned CLI (only if the var is not already set). Interactive sessions record `entrypoint: "cli"`.
- The transcript itself is fully valid: `claude -p --resume <sessionId>` resumes an SDK-created session without complaint. Only the picker hides it. Confirmed by driving the real picker under a pty ("No conversations found in this project" for a dir containing only an SDK transcript) and then resuming that session by ID successfully.
- SDK sessions also never append to `~/.claude/history.jsonl` (that file records prompts typed interactively).
- "Running agents" visibility is separate: interactive CLI processes self-register in `~/.claude/sessions/<pid>.json`; background jobs appear in `daemon/roster.json` and `jobs/*/state.json`. An SDK-spawned CLI in stream-json mode writes none of these, so `claude agents` and the picker's "still running as a background agent" guard cannot see SessionPlane's live runners. Consequence: the CLI will happily resume a session SessionPlane is actively driving — our one-live-driver rule protects only the SessionPlane→CLI direction (observer reads those files), not CLI→SessionPlane.

## Rejected fix

`Options.env` on the SDK replaces the subprocess env wholesale, and passing `{...process.env, CLAUDE_CODE_ENTRYPOINT: 'cli'}` would make sessions picker-visible. Rejected because the value is deliberately used by CC to segregate SDK sessions, feeds telemetry and possibly other gating we have not audited, and does nothing for the running-agents half (which would require writing CC-owned registry files, forbidden by our hard constraint). Revisit only if CC grows an official flag/setting to include SDK sessions in the picker.

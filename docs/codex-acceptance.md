# Codex parity acceptance

The automated smoke test starts the production `packages/daemon/dist/daemon.js`,
creates a Codex thread in a temporary Git directory, streams small turns,
checks an image response, interrupts a response and verifies recovery, proves
approval deny/allow outcomes using temporary files, then
restarts the daemon and pages backward through persisted history before resuming.
It also checks models, search, token usage, settings inapplicability, and catalog discovery. It uses the installed
Codex CLI and the developer's existing login. It creates a real saved Codex
thread and consumes account usage; the temporary workspace and daemon state are
removed afterward, while the thread remains in Codex history.

```sh
pnpm --filter @vsagent/daemon build
VSAGENT_CODEX_LIVE=1 pnpm --filter @vsagent/daemon test -- test/codex-live.test.ts
```

Optionally set `VSAGENT_CODEX_MODEL` to a model available to the account.
The default test suite skips this test. A skipped test is not live acceptance.
The CLI version is printed; never copy authentication or daemon tokens into task
notes. Missing CLI, signed-out account, network denial, and startup failure are
failures with actionable output, not successful empty results.

## Alex's Extension Development Host checklist

Build the workspace and launch the Extension Development Host using its checked-in
launch configuration. Record CLI version, build commit, date and each outcome on
TASK-18.4. This checklist requires Alex's actual review; automated tests cannot
check that acceptance criterion on his behalf.

- Create a Codex session, send a message, observe streaming, and send a follow-up.
- Resume an existing Codex thread and confirm earlier conversation appears.
- Change model and permission mode; verify the chosen values survive refresh.
- Select Auto for Codex: confirm its description says Codex reviews approvals
  automatically, the workspace sandbox stays enabled, and approval requests use
  native automatic review. Switch to Default and confirm human prompts return.
- Request a harmless command that needs approval. Check the prompt, allow it, and
  see the tool finish. Repeat with deny and verify the command does not run.
- Interrupt a long response; confirm the session settles and accepts another turn.
- Attach an image and ask about it. Confirm the picker offers images, no Selection
  or slash-command button appears, and a pasted/dropped PDF or text file is refused.
- Type `/plan`: an explanation appears and sending keeps the draft instead of
  silently submitting it as prose.
- Inspect an edited file: inline changes and file navigation work, while backup
  file-history diff and fork-from-message controls are absent.
- Open settings: it explicitly says the tier inspector applies to Claude only.
- Observe token accounting and confirm no dollar cost appears for Codex.
- Page backward in a long Codex thread; search text from an older turn and navigate
  to the result. Check Claude and Codex results remain identifiable.
- Exercise subagent activity and check its lane/status updates.
- Archive/delete a disposable thread using Codex; confirm it leaves the catalog.
- With an isolated signed-out or missing-CLI environment, refresh the extension:
  Codex history unavailability is visible once per transition. Restore availability
  and ensure an empty catalog does not trigger the warning.
- With a CLI version differing from the vendored version, verify a visible warning
  appears and connection continues. Do not replace or sign out the normal account
  merely to perform this check.
- Open a Claude session and confirm its fork, diff, slash-command, selection,
  settings and cost controls still work.

Current acceptance decisions: tokens only for Codex, fork hidden, warn and continue
on version skew, results distinguish provider, visible CLI/account absence.

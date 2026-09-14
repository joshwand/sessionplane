What you are picking up:
You are reviewing whether the completed detached-job substrate is unnecessarily complicated before work begins on its background-work panel. Alex asked for this review handoff after finding the recent work hard to understand; your deliverable is an evidence-based simplification assessment, not an implementation or rewrite.

Read first:
Start in /Users/dev/work/vsagent and read AGENTS.md, then run backlog instructions overview. Load project memory with .m if your executor supports it; otherwise read _memory/basicTruths/ and the opening entries of _memory/currentState/currentTaskState.md directly. The latest complexity concern is near the top; older continuation entries below the completion entry are historical.

Run backlog task view TASK-17.2 --plain, then backlog task view TASK-17.2.16.6 --plain and backlog task view TASK-17.3 --plain. Read .backlog/docs/designs/doc-1 - M3-Detached-Work-Design.md, particularly ownership, output, sampling, resource limits and approved decisions. AGENTS.md governs workflow, current Backlog records govern task status, and the approved design governs existing requirements; these take precedence over this handoff. Read the applicable Backlog detailed guide before any task lifecycle action, and use the CLI for all Backlog edits.

State you inherit:
TASK-17.2 and its children are Done. Built-daemon acceptance merged in cc27554; terminal expiry and recovery merged in 766e433. Completion records and memory were committed in f046d1f, and the complexity concern in 0c19b7e. The final implementation worktrees were removed. No unfinished implementation is waiting for you to resume.

Root independently ran pnpm build and the full workspace suite against the combined implementation: 2,434 tests passed, with four existing skips. Counts were protocol 49, session-view 73, transcript 213, daemon 934, webview 829 and extension 336. The integrated product tree matched the tested commit 5c3cfea. Logs were saved at /private/tmp/vsagent-17-final-build.log and /private/tmp/vsagent-17-final-tests.log; temporary files may no longer exist. These results support checked behavior, not a claim that the architecture is simple.

The backend supports managed process survival across daemon restart, bounded output, manual sample/feed delivery with durable acknowledgement, observe-only adoption and seven-day terminal expiry. Current Claude/Codex recursive Stop remains explicitly unavailable. The background-work panel is TASK-17.3, composer presentation is TASK-17.1, and periodic sampling retains its separate TASK-17.4 gate. Nothing was deployed, and the production daemon was not restarted for acceptance.

Your scope:
First map the ownership and durable state in packages/daemon/src/job-registry.ts, job-output-store.ts, job-output-disk.ts, job-output-budget.ts, job-resource-service.ts, job-resource-runtime.ts, job-delivery-receipts.ts, job-retirement-service.ts, job-supervisor.ts, managed-jobs.ts and adopted-jobs.ts. All of those filenames are relative to packages/daemon/src/. Trace their wiring in packages/daemon/src/server.ts and manual delivery through job-session-delivery.ts and job-sample-context.ts. Follow the relevant tests instead of assuming that class boundaries correspond to necessary independent responsibilities.

Explain one ordinary job lifecycle in plain language: start, collect output, restart the daemon, send output to an agent, finish, and eventually clean up. Identify which independent writers and crash boundaries require separate state, and where separate layers merely create coordination obligations. Distinguish merging source files from actually removing an ownership boundary or durable record.

Treat the previous assessment that cleanup may be overengineered as a hypothesis to test. Do not manufacture simplifications to agree with it. Inspect the retirement changes and tests for concrete evidence, including replay after owner shutdown, already-deleted quarantine, receipt cleanup, output-cache eviction and admission reopening. Preserve the distinction between a reproducible defect and a suspected race already prevented elsewhere in the code.

Produce a short review with file references, a recommendation to keep or simplify each material area, and at most a few prioritized changes. For each proposed change, explain what disappears, which guarantees remain, migration implications, and how it would be verified. Stop after the assessment. Do not implement changes, reopen completed tasks, begin the panel, or create a new backlog of speculative work without Alex choosing a direction.

Standing constraints:
Follow AGENTS.md for isolation, delegation, memory and task provenance. This is a read-only design review, so the main checkout is appropriate for inspection and memory notes. Any subsequently authorized implementation belongs in an isolated worktree. Keep reports and handoff scaffolding under _memory/currentState/ or an untracked temporary path, not as tracked files at the repository root.

Do not touch production processes or provider credentials. Do not write to ~/.claude or ~/.claude.json. Do not reduce verified process identity checks, adoption's observe-only boundary, bounded output, visible manual delivery or durable acknowledgement merely to reduce code size. Changes to approved behavior or resource policies are proposals for Alex to decide.

At handoff, unrelated user changes existed in task-71 and untracked tasks 66, 68, 69 and 73 under .backlog/tasks/. Recheck git status and preserve them. If tests are necessary, run the narrowest relevant cases. Existing dependencies worked with pnpm_config_verify_deps_before_run=false; pnpm's automatic dependency check otherwise attempted installation and hit a noninteractive purge prompt. Export PATH="$HOME/.asdf/shims:$PATH" for Node/pnpm. Local RPC tests needed sandbox escalation for loopback listeners. Do not forward Vitest worker flags through every package test script: the protocol script also runs tsc, which rejects them.

Open questions:
Can bookkeeping be consolidated without weakening the separate supervisor's ownership or restart guarantees? Would a simpler cleanup policy remove enough machinery to justify changing an approved requirement? Is a modest refactor worthwhile before the panel, or should the tested backend stay intact? You should recommend answers with evidence; Alex decides whether to authorize a refactor or change product behavior. No rewrite has been approved.

Definition of done:
Deliver a review Alex can understand without knowing the implementation. State whether the complexity is justified, where it is excessive if anywhere, and the smallest useful next step. Support technical claims with concrete code references and clearly identify unverified inferences. Save the review under _memory/currentState/, update current task memory with its location, and report what you inspected or tested. Do not claim implementation work or tests you did not perform.

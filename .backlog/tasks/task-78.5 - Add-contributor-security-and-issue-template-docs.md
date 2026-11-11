---
id: TASK-78.5
title: 'Add contributor, security and issue-template docs'
status: Done
assignee:
  - '@claude'
created_date: '2026-11-11 18:21'
updated_date: '2026-11-11 18:23'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 257152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A public repo needs a contributor entry point, a way to report vulnerabilities privately, and issue/PR templates. Development and release instructions currently live in the root README and move here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 CONTRIBUTING.md covers setup, build, the narrow and full test commands, the release process, and points to AGENTS.md for agent workflows
- [x] #2 SECURITY.md gives a private reporting channel and summarizes the local threat model (loopback daemon, bearer token, read-only ~/.claude, SecretStorage for keys)
- [x] #3 .github contains bug report, feature request and pull request templates
- [x] #4 .gitignore excludes *.vsix build outputs at any depth
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Implemented by delegated agent (branch worktree-agent-a780cebf0a5cac397, commits 42a08ec, ba02801), merged to main as f0584f6. Added CONTRIBUTING.md, SECURITY.md, .github/ISSUE_TEMPLATE/{bug_report,feature_request}.md, .github/pull_request_template.md. .gitignore already ignored *.vsix at any depth (verified with git check-ignore). Orchestrator spot-checked SECURITY.md claims against code: IDLE_EXIT_MS=45min (daemon/src/idle.ts), registration file mode 0o600 (registration.ts), unauthenticated /healthz (server.ts). Commands verified against package.json scripts, release.mjs and release.yml; build/test not run (docs only, no code change). Not claimed: ~/.vsagent directory permissions (mkdir has no mode). Docs reconciliation: repoStructure.md updated with root docs and .github/; systemArchitecture.md and designs need no change.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6e78991e-8150-4a9b-bd30-6be16b7fc01a] Added CONTRIBUTING.md, SECURITY.md and GitHub issue/PR templates for the public release (merge f0584f6). Verified documented commands against package.json scripts, scripts/release.mjs and release.yml; SECURITY.md threat-model claims spot-checked in daemon source; relative links resolve; *.vsix already ignored at any depth (git check-ignore). No code changed, so build/tests not rerun. repoStructure.md updated; no design changes.
<!-- SECTION:FINAL_SUMMARY:END -->

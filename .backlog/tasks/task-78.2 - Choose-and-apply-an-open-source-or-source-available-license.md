---
id: TASK-78.2
title: Choose and apply an open-source or source-available license
status: In Progress
assignee:
  - '@claude'
created_date: '2026-11-11T18:20:00Z'
updated_date: '2026-11-28T07:14:01Z'
labels: []
dependencies: []
parent_task_id: TASK-78
ordinal: 254152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/extension/LICENSE is proprietary "all rights reserved", which forbids use by anyone who finds the public repo. The user chooses the license; this task applies it. Blocks making the repository public.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The user has chosen a license
- [ ] #2 A root LICENSE and packages/extension/LICENSE carry the chosen license text
- [ ] #3 The license field in every package.json matches the chosen SPDX identifier
- [ ] #4 The packaged VSIX contains the new LICENSE
- [ ] #5 A THIRD_PARTY_NOTICES file ships in the repo and the packaged VSIX, listing the license of every dependency bundled into the VSIX (react, react-dom, @tanstack/react-virtual, mermaid, marked, dompurify, ws, zod, and the proprietary @anthropic-ai/claude-agent-sdk with its terms link)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[9ada3a9e-da1a-46f0-8ecb-091f4224997d] Decision (user): MIT. Reasons: no commercial plans; closed forks acceptable; outside contributions welcome via DCO sign-off; the product name is likely to change, so Apache-2.0's trademark clause buys little. Constraint found: packages/daemon/esbuild.mjs inlines @anthropic-ai/claude-agent-sdk (proprietary, 'All rights reserved', terms at https://code.claude.com/docs/en/legal-and-compliance) into dist/daemon.mjs, which ships in the VSIX; this rules out GPL/AGPL without a linking exception and makes a third-party notices file necessary. Not yet checked: whether Anthropic's terms permit redistributing the SDK inside a public VSIX. Copyright line names the author, not the product, so the rename (see TASK-78 rename subtask) does not block this task.

[080caeca-3d8b-4b55-a69e-637d9daf2cd9] User decision (during TASK-78.3): license is MIT. LICENSE files and package.json license fields not yet changed.

[080caeca-3d8b-4b55-a69e-637d9daf2cd9] Delegated worktree agent, branch worktree-agent-a1115e611d8d987ad: fe0c35a (MIT LICENSE files, license MIT in all 7 package.json), 1dc82eb (THIRD_PARTY_NOTICES.md), c45f6cd (generator scripts/third-party-notices.mjs from build sourcemaps; package script and release.yml regenerate it; only root copy tracked). Orchestrator verified: LICENSE text, all license fields, VSIX contains extension/LICENSE.txt and extension/THIRD_PARTY_NOTICES.md, generator rerun is a no-op, content diff vs the hand-run version is version ordering plus the khroma row. Notable bundled licenses: elkjs EPL-2.0, dompurify MPL-2.0 OR Apache-2.0, chevrotain Apache-2.0. Merge approved by user; pending (merge command was blocked by the permission classifier).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-28T07:08:22Z

---

executor: claude
session: 080caeca-3d8b-4b55-a69e-637d9daf2cd9
starting: delegating MIT license application to a worktree agent; copyright holder "vsagent contributors" per user

---
<!-- COMMENTS:END -->

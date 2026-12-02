---
id: TASK-78
title: prepare project for public consumption
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-16 17:21'
updated_date: '2026-11-29 07:25'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
i want to make this repo/project public, so need to add proper docs, screenshots.
requires planning.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Decisions (user, 6e78991e-8150-4a9b-bd30-6be16b7fc01a): license deferred (blocks visibility flip); keep history but audit first; scope = root README rewrite, screenshots, repo hygiene; install stays GitHub Releases VSIX (no Marketplace).

Proposed subtasks, one deliverable each:
1. Audit history and tracked content for secrets/PII before going public: run gitleaks over all 1,463 commits; review transcript fixtures, _memory/, .backlog/, spikes/, docs/ for personal names, emails, home paths, tokens. Output: findings report plus fixes for current-tree issues; anything in history escalated to the user (rewrite vs accept). Blocks visibility flip.
2. License decision (user): replace proprietary packages/extension/LICENSE, add root LICENSE, update package.json license field. Blocks visibility flip and the README license section.
3. Rewrite root README for users: what it is, feature list, requirements (VS Code >=1.95, Claude Code and/or Codex CLI installed and authenticated), install from public Releases page (direct download, no gh auth), quick start, privacy/data note (reads ~/.claude read-only, local loopback daemon with bearer token, state in ~/.vsagent, sessions outlive the editor), status/limitations. Move provider-profile reference to docs/providers.md unchanged in substance; move Development/Releasing to CONTRIBUTING.md. Update packages/extension/README.md to drop "distributed privately" framing.
4. Screenshots: capture from the real extension against a throwaway demo project with real (non-personal) sessions; no fabricated content. Shots: sidebar, streaming chat with tools/diff, permission card, settings editor, background-work dock; optional short GIF. Store in docs/images/, optimized; embed in README. Capture needs the user or a driven Extension Host; arranged before starting.
5. Repo hygiene: CONTRIBUTING.md (setup, narrow test loop, release, pointer to AGENTS.md), SECURITY.md (private reporting channel, threat model summary), .github issue/PR templates, confirm .gitignore covers *.vsix.

Order: 1 and 5 can start now in parallel; 3 after 5 (README links CONTRIBUTING); 4 after 3; 2 any time before the flip. Verification: links resolve, markdown renders on GitHub, install steps run on a clean machine/profile, audit report clean or user-accepted.
<!-- SECTION:PLAN:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-11-11 18:18
---
executor: claude
session: 6e78991e-8150-4a9b-bd30-6be16b7fc01a
starting: planning public-release docs; gathering scope decisions from the user
---
<!-- COMMENTS:END -->

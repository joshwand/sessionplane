---
id: TASK-164
title: >-
  Plan user-facing documentation: content outline, tooling, hosting and
  maintenance
status: Done
assignee:
  - '@claude'
created_date: '2026-12-02T03:49:03Z'
updated_date: '2026-12-02T04:18:36Z'
labels: []
dependencies: []
ordinal: 326152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The README now carries only a hero screenshot, and users need real documentation: installs, authentication scenarios, per-harness pages (auth options, config, limitations), a full harness feature-support matrix, the settings screen, and troubleshooting. Docs will live in GitHub and/or on a future website. The user wants a comparison of doc tooling (GitHub wiki, Sphinx, MkDocs, Docusaurus, Zensical, Starlight and similar) for user-facing docs, and of hosting (GitHub Pages versus a self-hosted Dokploy server building a static site from a git repo), plus a plan for generating and maintaining the docs, including screenshots from the scripts/screenshots pipeline.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A design in _memory/knowledgeBase/designs/ compares documentation tools against criteria for this project and recommends one with reasons
- [x] #2 The design compares GitHub Pages and the Dokploy server for hosting and recommends one
- [x] #3 The design gives a page-level outline covering at least installs, authentication scenarios, per-harness pages, a full feature-support matrix, the settings screen and troubleshooting
- [x] #4 The design describes how docs and their screenshots are generated, kept in sync with the code, and reviewed
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Two Opus planning agents wrote _memory/knowledgeBase/designs/user-documentation-tooling.md (recommends Astro Starlight on GitHub Pages via Actions; Material for MkDocs in maintenance mode, Zensical beta; Dokploy previews discouraged for public repos) and user-documentation.md (site map with sources of truth and screenshots per page, generated matrix/commands/settings/provider tables with --check drift mode, screenshot manifest of about 30 steps, maintenance rules, 18-step phased plan). Found: docs/providers.md overstates quota fallback (TASK-31 open); harness capabilities are not defined in one place in code. Awaiting user answers to the open questions in both designs.

[bd367283-2052-4d8e-860e-cea2082be935] User decisions recorded in both designs: Starlight on GitHub Pages; top-level site/ outside the default build; sessionplane.sh/docs; PR workflow only on site/ changes (build, links, drift, typecheck, tests, artifact); plain .md with .mdx only for tabs; YAML feature matrix now, protocol flags later; first release = install, getting started, auth, harness pages + matrix, troubleshooting; Codex shots deferred; dark only; fallback omitted until TASK-31 and docs/providers.md corrected; site tracks latest release, so build and deploy go in the tag-push release.yml; contributor docs leave docs/; Dokploy exists but stays the fallback host.

[bd367283-2052-4d8e-860e-cea2082be935] Docs workflow also triggers on generator inputs (user decision); designs updated.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-02T03:49:13Z

---

executor: claude
session: bd367283-2052-4d8e-860e-cea2082be935
starting: two Opus planning agents in parallel: tooling and hosting comparison; content outline and generation/maintenance plan

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[bd367283-2052-4d8e-860e-cea2082be935] Two designs: user-documentation-tooling.md (Starlight on GitHub Pages at sessionplane.sh/docs, top-level site/, PR checks on site/ and generator-input changes, build and deploy in the tag-push release workflow) and user-documentation.md (site map with sources of truth, generated matrix/commands/settings/providers with a drift check, screenshot manifest, maintenance rules, 18-step plan). User decisions recorded in both.
<!-- SECTION:FINAL_SUMMARY:END -->

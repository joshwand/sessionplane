# User documentation tooling and hosting

Status: proposed under TASK-164; no tool is installed and no site exists. Content
outline, generation and maintenance live in
[user-documentation.md](user-documentation.md). This file covers which static site
tool builds the user docs and where the built site is hosted.

Version and maintenance facts below were checked against the npm and PyPI
registries and project sites on 2026-12-01. Registry versions and dates come from
`registry.npmjs.org` and `pypi.org/pypi/<name>/json` on that date.

## Requirements

1. **Markdown source in this repository.** Docs live next to the code so a pull
   request that changes behavior also changes the page that describes it. Plain
   Markdown is preferred; component syntax (MDX) is acceptable where it buys tabs
   or generated content, but pages should still read sensibly in the GitHub file
   view.
2. **Search.** Full-text search that works on a static host with no external
   service or account. Hosted search (Algolia DocSearch) is acceptable only as an
   optional upgrade.
3. **Screenshots.** The Playwright pipeline in `scripts/screenshots/` produces 2x
   PNGs. The tool must display them at 1x CSS size, allow light and dark variants
   that follow the site theme, and preferably optimize them (WebP/AVIF, lazy
   loading) at build time.
4. **Wide tables.** The harness feature-support matrix (Claude Code, Codex,
   Copilot and later harnesses, by feature) needs horizontal scrolling or a
   responsive layout, and should be generated from data rather than hand-edited.
5. **Tabs and admonitions.** Per-harness and per-auth-scenario variants of the same
   instructions (for example Claude subscription login versus API key versus
   provider profile) need tabs, ideally synchronized across a page so choosing
   "Codex" once switches every tab group. Notes and warnings need admonitions.
6. **Generated reference pages.** The settings reference comes from
   `packages/extension/package.json` `contributes.configuration` (about 90
   `sessionplane.*` keys with `markdownDescription`, `scope` and `default`) plus
   the settings window schema in `packages/extension/src/settings-*.ts`. The
   feature matrix comes from a data file. A pre-build Node script that writes
   Markdown works with any tool; native build-time data loading is a plus.
7. **Versioning.** The extension is at 0.5.0, released from `main`, and users run
   the latest Marketplace build. "Latest only" is correct until 1.0. After 1.0,
   versioned docs are only worth their cost if older majors stay supported, which
   is unlikely for a small team. Folder- or branch-based versioning added later is
   enough; native versioning is a minor plus.
8. **Low maintenance.** One or two maintainers. Dependency upgrades should be rare
   and mechanical, and the tool should have an active, funded maintainer.
9. **Path to the product website.** The docs must either become the product
   website (custom landing page, own domain) or sit under it at `/docs` without a
   second build system.
10. **Toolchain fit.** The repo is a pnpm 11 workspace (`packages/*`), TypeScript,
    Vite, React 18 webview, vitest. A Node-based tool adds no new runtime to CI or
    contributor machines; a Python tool adds `uv`/`pip` and a lockfile.
11. **Cost.** Free for a public MIT repository.

## Tool comparison

### Current state of each candidate (checked 2026-12-01)

- **Material for MkDocs**: in maintenance mode since 2025-11-05; 9.7.0
  (2025-11-11) was the last feature release, and the announced window for critical
  and security fixes ran to 2026-11-05. PyPI still shows 9.8.2 published
  2026-11-19, with the classifier "Development Status :: 7 - Inactive". MkDocs 1.x
  itself has had no release since 1.6.1 (2024-08-30); the Material team calls it
  unmaintained, and MkDocs 2.0 is a pre-release rewrite with breaking changes.
  Sources:
  [Zensical announcement, 2025-11-05](https://squidfunk.github.io/mkdocs-material/blog/2025/11/05/zensical/),
  [What MkDocs 2.0 means, 2026-02-18](https://squidfunk.github.io/mkdocs-material/blog/2026/02/18/mkdocs-2.0),
  [PyPI mkdocs-material](https://pypi.org/project/mkdocs-material/).
- **Zensical**: successor from the Material team, Rust core, reads `mkdocs.yml`.
  Latest 0.1.4 (2026-11-27), PyPI classifier "4 - Beta". It natively
  reimplements a fixed list of MkDocs plugins (search, blog, macros, mike,
  privacy, social, redirects, git-revision-date-localized, and others); it does not
  run arbitrary MkDocs plugins or hooks. The public module API is planned, with
  early access through the paid Zensical Spark membership first. Versioning beyond
  the mike fork, i18n and advanced search are roadmap items without dates. Sources:
  [plugin compatibility](https://zensical.org/compatibility/plugins/),
  [roadmap](https://zensical.org/roadmap/),
  [PyPI zensical](https://pypi.org/project/zensical/).
- **Astro Starlight**: `@astrojs/starlight` 0.43.2 (2026-11-26), peer
  dependency Astro ^7.2.10 (Astro 7.4.14, 2026-12-01). Still pre-1.0; minor
  releases carry breaking changes (0.41 dropped Astro 6 support). Built-in Pagefind
  search, asides, synchronized `<Tabs syncKey>`, Astro image optimization, splash
  page template. Versioning through the community `starlight-versions` plugin
  (0.10.2, 2026-10-30). Sources:
  [What's new in Astro, June 2026](https://astro.build/blog/whats-new-june-2026/),
  [Starlight 0.39](https://astro.build/blog/starlight-039/),
  [starlight-versions](https://starlight-versions.vercel.app/getting-started).
- **Docusaurus**: stable 3.10.2 (2026-07-10). 3.10 is announced as the last 3.x
  minor; 4.0 canaries are publishing (`4.0.0-canary-7150`, 2026-11-28), so a major
  migration is near. Native versioning, React/MDX, search through Algolia DocSearch
  or a community local-search plugin. Sources:
  [Docusaurus 3.10](https://docusaurus.io/blog/releases/3.10),
  [npm @docusaurus/core](https://www.npmjs.com/package/@docusaurus/core).
- **VitePress**: stable 1.6.4 dates from 2025-08-05; 2.0 has been in alpha
  through 2026 (`2.0.0-alpha.21`, 2026-10-25). Vue-based. Source:
  [npm vitepress](https://www.npmjs.com/package/vitepress).
- **Sphinx with MyST**: Sphinx 9.2.0 (2026-10-21), myst-parser 5.2.0
  (2026-11-10). Mature and actively maintained; Python toolchain.
- **GitHub wiki**: disabled on this repository. Separate git repo, no build step,
  no PR review for edits, no generated pages, no custom domain.
- **Hosted (Mintlify, GitBook)**: Git-synced Markdown with hosted editor and AI
  features. Mintlify's paid tier is reported at roughly $250 to $540 per month
  depending on source and date; GitBook charges per site plus per user. Figures are
  from third-party summaries such as
  [Featurebase, 2026](https://www.featurebase.app/blog/gitbook-vs-mintlify) and
  were not confirmed on the vendors' pricing pages.

### Scored against the requirements

Scores: 3 meets well, 2 meets with work, 1 weak, 0 fails.

| Requirement | GitHub wiki | Sphinx + MyST | MkDocs + Material | Zensical | Docusaurus 3 | Starlight | VitePress | Mintlify / GitBook |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1. Markdown in repo, PR-reviewed | 0 | 3 | 3 | 3 | 2 (MDX) | 2 (MDX for tabs) | 3 | 2 (synced) |
| 2. Static search | 1 | 2 | 3 | 3 | 2 (plugin or Algolia) | 3 (Pagefind) | 3 (MiniSearch) | 3 |
| 3. Screenshots, light/dark | 1 | 2 | 3 | 3 | 2 | 3 | 2 | 2 |
| 4. Wide tables | 1 | 2 | 3 | 3 | 2 | 2 | 2 | 2 |
| 5. Synced tabs, admonitions | 0 | 3 (sphinx-design) | 3 | 3 | 3 | 3 | 2 (code groups only) | 3 |
| 6. Generated reference pages | 0 | 3 | 2 (macros) | 2 (pre-build script) | 3 | 3 (content loaders) | 3 (data loaders) | 1 |
| 7. Versioning when needed | 0 | 2 | 2 (mike) | 2 (mike fork) | 3 | 2 (plugin) | 1 | 3 |
| 8. Low maintenance, healthy project | 3 | 2 | 0 (inactive) | 1 (beta) | 2 (v4 pending) | 2 (pre-1.0 churn) | 1 (stalled stable) | 3 |
| 9. Becomes product website | 0 | 1 | 1 | 1 | 2 | 3 (Astro) | 2 | 1 |
| 10. Node/pnpm toolchain fit | 3 | 0 | 0 | 0 | 3 | 3 | 3 | 2 |
| 11. Cost | 3 | 3 | 3 | 3 | 3 | 3 | 3 | 0 to 1 |
| **Total (of 33)** | 12 | 23 | 23 | 24 | 27 | 29 | 25 | 22 to 23 |

### Deal-breakers per tool

- **GitHub wiki**: edits bypass pull requests, so docs cannot change in the same
  PR as code; no generated pages, no theme, no domain. Ruled out.
- **Sphinx with MyST**: capable and stable, and MyST covers admonitions and
  sphinx-design covers tabs. It adds a Python toolchain to a Node repo, its default
  themes and search are weaker than the alternatives for a product-facing site,
  and it is a poor base for a marketing landing page. Its strength (API docs from
  Python docstrings) does not apply here.
- **MkDocs with Material**: best authoring syntax for this content (plain-Markdown
  `=== "Codex"` tabs, `!!! note` admonitions, `#only-dark` image fragments). Both
  MkDocs 1.x and Material are now inactive, so a new project should not start on
  them.
- **Zensical**: keeps Material's authoring syntax and theme, is fast, and is the
  natural home for Material users. For a new Node project it is still beta (0.1.x),
  adds Python, and its extension story (module API) is unreleased and paid-first.
  It has no landing-page or website story beyond theme overrides. It becomes the
  front-runner only if plain-Markdown tabs readable on GitHub matter more than
  toolchain fit and the website path.
- **Docusaurus**: complete feature set including the best native versioning, and
  React matches the webview. It is the heaviest option (React SSR build, swizzled
  components, MDX 3 strictness), local search needs a community plugin, and a 3 to
  4 major migration is imminent. Versioning, its main advantage, is not needed
  before 1.0.
- **Starlight**: meets every requirement with the smallest configuration, and
  because it is an Astro integration the same project can grow into the product
  website (custom landing page, marketing pages, blog) at the same domain. Costs:
  tabs and image components require `.mdx` pages, which render as raw component
  tags in the GitHub file view; pre-1.0 minors sometimes need small config changes,
  and Astro majors force Starlight upgrades.
- **VitePress**: light and pleasant, with good data loaders and local search, but
  the stable line has not had a release since August 2025 while 2.0 sits in alpha,
  general-purpose content tabs need a plugin, and Vue is a second UI framework in a
  React repo.
- **Mintlify / GitBook**: polished, but recurring cost for features the free tools
  cover, generated pages must still be produced by a script and committed, and the
  product website would live on a vendor's platform.

## Hosting comparison

The site is static output (HTML, CSS, JS, images, a Pagefind index), so hosting is
a question of build trigger, previews, TLS and who keeps the server alive.

| Concern | GitHub Pages via Actions | Self-hosted Dokploy |
| --- | --- | --- |
| Build | Workflow on push to `main`: pnpm install, generate reference pages, build, `actions/upload-pages-artifact`, `actions/deploy-pages` | Dokploy watches the repo through its GitHub App and builds with Nixpacks (Publish Directory `dist`), Railpack, or a Dockerfile, then serves through NGINX |
| Custom domain, HTTPS | CNAME or apex records; GitHub provisions and renews the certificate; "Enforce HTTPS" option | Domain per app; certificates through the Traefik proxy Dokploy runs (Let's Encrypt) |
| PR previews | Not native. `actions/deploy-pages` deploys one artifact per site, so per-PR URLs need either a `gh-pages` branch scheme (for example `rossjrw/pr-preview-action`) or a second host. A PR build check plus a downloadable artifact is free and simple | Built in for GitHub-integrated apps: one deployment per PR, rebuilt on each push, removed on close, default limit 3, wildcard or sslip.io domains. Dokploy's docs recommend against previews on public repositories because outside contributors can trigger builds on the server; this repository is public |
| Limits | Site up to 1 GB, soft 100 GB/month bandwidth, 10-minute deploy timeout | Whatever the server allows |
| Reliability | GitHub's CDN; no server to run | One server: OS patches, Docker, Dokploy upgrades, disk, backups, and uptime are the team's job |
| Cost | Free for public repositories | Server cost, plus maintenance time |
| Coupling to the future website | Fine while the website is static. If it later needs server code (signup, a hosted web client, APIs), that part moves elsewhere and the static site can stay or move | Can host static and server parts side by side under one domain |

Sources:
[GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
[actions/deploy-pages](https://github.com/actions/deploy-pages),
[rossjrw/pr-preview-action](https://github.com/rossjrw/pr-preview-action),
[Dokploy build types](https://docs.dokploy.com/docs/core/applications/build-type),
[Dokploy preview deployments](https://docs.dokploy.com/docs/core/applications/preview-deployments).

**Other hosts.** Cloudflare (Workers static assets, which Cloudflare now
recommends over Pages for new projects) and Netlify both build from GitHub, give
free per-PR preview URLs, and handle TLS. They change the answer only if hosted PR
previews become a requirement; even then, the build stays the same and only the
deploy step changes. Source:
[Cloudflare: migrate from Pages](https://developers.cloudflare.com/workers/static-assets/migrate-from-pages/).

## Recommendation

**Astro Starlight, hosted on GitHub Pages, built by a GitHub Actions workflow.**

Reasons:

- It scores highest against the requirements and has no deal-breaker. Search,
  synchronized per-harness tabs, admonitions, image optimization and dark mode work
  out of the box.
- It runs on the existing Node/pnpm toolchain, so CI and contributors need nothing
  new, and the generator scripts can import `packages/extension/package.json` and
  TypeScript settings modules directly.
- Astro content loaders (or a pre-build script writing Markdown) produce the
  settings reference and feature matrix from source data, so those pages never
  drift from the code.
- The same Astro project can serve a custom landing page at `/` and docs at
  `/docs`, which covers the future product website without a second build system.
- GitHub Pages is free, needs no server, and handles the custom domain and HTTPS.
  A self-hosted Dokploy server adds patching and uptime work, and its main
  advantage (PR previews) is one its own docs advise against on a public repo.

Shape of the setup (details for the implementation task):

- A top-level `site/` workspace package, excluded from the default build,
  with a `docs:build` script that runs the reference generators and then
  `astro build`.
- PR workflow: runs only when a pull request changes `site/` or the inputs to
  generated pages; builds the site,
  checks links, runs the drift check, typecheck and tests, and uploads the build
  as an artifact. No hosted previews.
- Deploy: the tag-push release workflow builds and deploys with
  `actions/deploy-pages`, so the site tracks the latest release.
- Screenshot convention: the Playwright pipeline writes `name.light.png` and
  `name.dark.png` at 2x; the site shows the variant matching Starlight's
  `data-theme` and sets display width to half the pixel width.
- Authoring convention: plain `.md` with `:::note` asides by default; `.mdx` only
  for pages that need tabs or components.

What would change the recommendation:

- If pages that read cleanly in the GitHub file view become a hard requirement,
  switch the tool to Zensical once it reaches a stable release; its plain-Markdown
  tabs avoid MDX.
- If supporting several released majors at once becomes a requirement after 1.0,
  reconsider Docusaurus (native versioning) or adopt `starlight-versions`.
- If hosted PR previews become a requirement, keep Starlight and move deploys to
  Cloudflare or Netlify rather than self-hosting.
- If the product website needs server-side features, host that part on Dokploy or
  a platform host and keep docs static wherever they are.

Exit path:

- Content stays Markdown in the repository. Moving to another tool means
  converting asides and the MDX tab/component pages (a scripted rewrite) and
  rewriting the theme and landing page; prose and screenshots carry over unchanged.
- Generators that emit Markdown files are tool-independent; keep them as scripts
  rather than Starlight-specific loaders if exit cost matters more than elegance.
- Hosting is a static directory and a DNS record; moving off GitHub Pages is a
  deploy-step change and a CNAME update.

## Decisions (TASK-164)

1. Tool and hosting: Astro Starlight on GitHub Pages.
2. Workspace placement: a top-level `site/` directory in `pnpm-workspace.yaml`,
   excluded from the default `pnpm -r build`.
3. Domain: docs are served at `sessionplane.sh/docs`; the root of the domain is
   left for the future product website.
4. Pull-request checks: a workflow runs only when a pull request changes files
   under `site/` or the inputs to generated pages (`packages/extension/package.json`,
   the feature data file, the provider presets module). It builds the site, checks internal links, runs the
   generated-content drift check, runs typecheck and tests, and uploads the built
   site as an artifact. No hosted previews. The release workflow repeats the
   drift check. As built (TASK-165.5, feature branch): `.github/workflows/docs.yml` also
   watches the screenshot manifest and scripts, `docs/images/`, the README and the
   lockfile; internal links are checked by `starlight-links-validator` inside the
   site build; `screenshots:check` runs non-strict; it also runs on pushes to `main`.
5. Authoring: plain `.md` with `:::note` asides by default; `.mdx` only for the
   few pages that need tabs or components.
6. Publishing: the site tracks the latest release, so the docs build and deploy
   run in the tag-push release workflow (`release.yml`) rather than on push to
   `main`.
7. Screenshots are dark theme only for now; the light/dark variant convention
   above is deferred.
8. Dokploy: a Dokploy server is already maintained, which lowers its marginal
   cost. GitHub Pages remains the choice because previews are not wanted and the
   public-repo preview caveat still applies; Dokploy stays the fallback host if
   GitHub Pages stops fitting.

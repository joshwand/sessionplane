# User documentation: content and maintenance

Status: approved direction (TASK-164); decisions are listed in section 7. Covers what the user-facing
documentation contains and how it is generated and kept current. The choice of
documentation tool and hosting is in
[user-documentation-tooling.md](user-documentation-tooling.md); this design
assumes only Markdown pages with front matter, tables, admonitions and tabs, and a
build step that can run Node scripts.

## 1. Audience and goals

Readers, in rough order of volume:

| Reader | Arrives wanting to | Pages they need first |
| --- | --- | --- |
| New installer | Install the VSIX, see their existing sessions, start one | Install, Getting started |
| Claude Code user | Know which Claude features work and how auth is picked up | Claude Code, Authentication |
| Codex user | Know what is missing compared with Claude, and how Codex is found and signed in | Codex, Feature support |
| User behind a company proxy or gateway | Route sessions through a gateway, proxy or on-prem endpoint with their own credentials | Authentication, Custom gateways and proxies, Environment and secrets |
| Multi-provider user | Use OpenRouter, Z.ai or the Anthropic API instead of CLI sign-in | Provider profiles, Settings |
| Troubleshooter | Fix "no sessions", "daemon won't start", "CLI not found", outdated daemon | Troubleshooting, Data locations |
| Security reviewer | Know what runs, what is stored where, and what leaves the machine | Privacy and data locations, SECURITY.md |

Goals:

- A new user goes from download to a first chat on one page.
- Every authentication scenario the product supports has a page that starts from
  the scenario ("my company uses a proxy") and ends with a working session.
- Harness differences are stated in one table that cannot drift from the README.
- Command and setting lists are complete because they are generated.
- Every page names what it does not cover yet, instead of implying parity.

README after the docs site exists. The README already shows only the hero
screenshot and short sections. It keeps: tagline, hero image, "When to use",
the short feature list, the summary harness table (generated, see section 3),
status and requirements, the three-step install, quick start, short privacy
statement, "Where this is going", license and links. It hands off to the docs:
provider and gateway setup (the authentication pages, which absorbed the former
`docs/providers.md`), the full feature matrix,
settings, troubleshooting (today a section of `CONTRIBUTING.md`), and data
locations (today part of `SECURITY.md`).

Material outside user docs: `CONTRIBUTING.md` (build, test, release),
`contributing/codex-acceptance.md` (maintainer acceptance checklist) and
`contributing/screenshots.md` (pipeline instructions) stay contributor-facing and
outside the site build. The docs
site links to `CONTRIBUTING.md` and `SECURITY.md` rather than copying them;
`SECURITY.md` keeps the reporting policy and the threat model, and the data
locations page summarizes the file list and links back.

## 2. Site map

"v1" marks pages needed for the first public release; "later" pages can follow.
Source-of-truth paths are what a page must agree with; a change there should
trigger a review of the page (section 5).

### Start

**Overview** (v1). What SessionPlane is, the hero shot, supported harnesses in one
line, links into Install and Authentication.
Source: `README.md`. Shots: `hero`.

**Install** (v1). Requirements (VS Code 1.95+, macOS/Linux/WSL), downloading the
VSIX from Releases, `Extensions: Install from VSIX...`, updating, uninstalling and
what uninstall leaves behind (`~/.sessionplane`), installing and signing in to at
least one harness CLI, and how the daemon finds it (`claude` via login-shell
`command -v`, `codex` on `PATH`, `SESSIONPLANE_CLAUDE_EXECUTABLE` and
`SESSIONPLANE_CODEX_EXECUTABLE` overrides). Reloading every window after an update.
Source: `packages/extension/package.json` (`engines`, `version`),
`CONTRIBUTING.md` Troubleshooting, the CLI lookup in `packages/daemon/src/runners/claude-sdk.ts` and `codex-executable.ts`,
`daemon-lifecycle.md` (Build changes and legacy windows).
Shots: `install-activity-icon` (Activity Bar with the Agent Sessions icon).

**Getting started** (v1). First session end to end: open the Sessions view,
preview versus pinned tabs, `SessionPlane: New Session` and its pickers (folder,
main checkout or worktree, agent, provider), sending a message, approving a
request, closing VS Code and coming back.
Source: `packages/extension/src/extension.ts` (new-session flow),
`sidebar-webview-plan.md`. Shots: `sidebar`, `new-session-folder`,
`new-session-worktree`, `new-session-agent`, `chat`, `permission`.

### Authentication and providers

**Authentication overview** (v1). A decision table from scenario to page: use the
CLI's own sign-in; use an API key with a shipped profile; use a company gateway;
go through an HTTP proxy; pass extra secrets. Explains that the profile is bound
at session creation and recorded per session, and that environment changes apply
when a runner starts or resumes.
Source: `session-profile-selection.md`. Shots: none.

**CLI sign-in** (v1). The default: sessions use whatever `claude` or `codex` is
signed in as. How to tell it is in use (the CLI-auth row in the new-session
picker), what "signed out" looks like for each harness (Claude `authRequired`,
Codex availability states), and the Anthropic API profile being separate from
Claude CLI sign-in.
Source: `DaemonStatus.authRequired` and `CodexAvailability` in
`packages/protocol/src/types.ts`, `custom-settings-window.md` (Navigation and
coverage). Shots: `new-session-provider` (picker with the CLI-auth row).

**Provider profiles and API keys** (v1). Shipped profiles table (generated),
storing a key with `Set Provider API Key...`, using an exported environment
variable instead, `Show Provider Credential Source...`, clearing a key, selecting
a primary profile per harness in Settings or JSON, workspace overrides, hiding a
profile on this machine.
Source: `packages/protocol/src/provider-presets.ts` (`PROVIDER_PRESETS`),
`packages/protocol/src/providers.ts` (credential variable defaults),
`packages/extension/src/settings-service.ts`.
Shots: `settings-providers`, `settings-profile-edit`.

**Custom gateways and company proxies** (v1). Defining a custom profile in the
settings screen, then the same in JSON: `baseUrl`, `harnessBaseUrl` for Codex's
OpenAI-compatible root, `anthropicCredentialVar` (API-key header versus bearer),
catalog with canonical names, model discovery for OpenAI-compatible endpoints and
its untrusted-workspace limit, endpoints that need no key
(`SESSIONPLANE_NO_AUTH_TOKEN` placeholder), overriding a shipped profile. Proxy
recipes: `HTTPS_PROXY` through `sessionplane.env`, proxy tokens through
`sessionplane.envSecrets`, corporate CA bundles (`NODE_EXTRA_CA_CERTS`, a recipe no SessionPlane code
handles, to be verified against each harness before publishing), and the
requirement that variables be visible to the process that starts the daemon.
Source: `packages/protocol/src/providers.ts`, `model-catalog-discovery.md`,
`model-picker.md`.
Shots: `settings-profile-advanced`.

**Environment variables and secrets** (v1). `sessionplane.env` and
`sessionplane.envSecrets`, the Set/Clear Environment Secret commands, profile-level
`env`/`envSecrets`, the precedence order (ambient, cwd-scoped settings, profile,
derived profile variables), folder-scope rules, and launch failures for bad
references. Source:
`custom-settings-window.md` (Environment). Shots: `settings-environment`.

**Fallback on quota errors** (held: no page exists until TASK-31 closes, per decision 6; the former `docs/providers.md` Fallback section was dropped when its other sections moved into the authentication pages). What a
fallback chain is and how model equivalence works. The page must state the current
gap: the daemon does not yet apply the configured chain on create or resume
(`systemArchitecture.md`, TASK-31).
Source: `session-profile-selection.md`.
Shots: `settings-fallback`.

### Harnesses

**Feature support** (v1). The full matrix (generated from the data file in section
3): rows are features, columns are harnesses, cells are Yes / Partial / No /
Planned with a footnote for every Partial and No. Includes features the README
summary omits: model switching, permission-mode switching, provider profiles,
worktrees, transcript search, PDF and text attachments, cost display (token counts
only for Codex), compaction and rename, background work, file-history diffs,
settings-tier inspector.
Source: `docs/data/harness-features.yaml`, cross-checked against
`codex-parity.md` (Capability boundaries), `codex-compact-command.md`,
`codex-rename-command.md`, and the provider checks in
`packages/webview/src/App.tsx`, `ComposerToolbar.tsx`,
`packages/extension/src/chat-panel.ts`. Shots: none.

**Claude Code** (v1). Requirements and CLI lookup, auth options (CLI sign-in,
Anthropic API, OpenRouter, Z.ai, custom gateway), what SessionPlane reads under
`~/.claude` and that it never writes there, settings and hooks loading from the
session's working directory (with the untrusted-repository warning from
`SECURITY.md`), fork, plan review, slash commands, file-history diffs, limitations.
Source: `packages/daemon/src/runners/claude-sdk.ts`, `packages/transcript/`,
`projectScope.md` (hard constraints), `SECURITY.md`. Shots: `chat-plan-review`,
`chat-fork`, `chat-diff`.

**Codex** (v1). Requirements and CLI lookup, sign-in and availability states,
profiles that serve Codex (OpenRouter, Z.ai, custom with `harnessBaseUrl`),
supported commands (`/compact`, `/rename`), image-only attachments, token counts
without dollar values, CLI version warnings, and the unsupported list from
`codex-parity.md`. Source: `codex-parity.md`, `packages/daemon/src/runners/codex*.ts`,
`CodexAvailability` in `packages/protocol/src/types.ts`.
Shots: `codex-chat`, `codex-commands` (both need Codex demo sessions; see
section 4).

**Future harness page template** (v1 as a template file, page published per
harness). A fixed outline every harness page follows: status, requirements, how
the CLI or SDK is found, auth options, configuration, supported features (a
filtered view of the matrix), limitations, troubleshooting entries. GitHub Copilot
gets a page only when its code reaches main; until then it appears as "Planned"
in the matrix. Source: `copilot-provider.md` when it ships.

### Using SessionPlane

**Sessions sidebar** (v1). Grouping by project and time, status meanings
(running, needs input, idle, done, error), preview versus pinned tabs, pin,
archive, read and unread, filter, transcript search, context-menu actions, new
session in a project, open in new window.
Source: `packages/webview/src/sidebar/`, `packages/session-view/`,
`sidebar-visual-spec.md`, `session-read-state.md`, `transcript-search.md`,
`menus` in `packages/extension/package.json`.
Shots: `sidebar`, `sidebar-search`, `sidebar-filter`, `sidebar-context-menu`.

**Chat** (v1). Composer, slash commands and `@`-file completion, attaching the
editor selection, images and files, thinking and tool rows, subagent cards,
diffs, file links, model picker with stars and recents, remote image hosts.
Source: `packages/webview/src/App.tsx`, `Composer.tsx`, `blocks.tsx`,
`chat-markdown-media.md`, `model-picker.md`, `session-view-visual-spec.md`.
Shots: `chat`, `chat-slash`, `chat-at-file`, `chat-subagent`, `chat-model-picker`.

**Approvals, permission modes and plans** (v1). Permission cards, allow and deny,
the permission modes and switching mid-session, the default mode setting and the
rule that workspace or folder values cannot raise the user's level, question
cards, plan review.
Source: `PERMISSION_MODES` in `packages/protocol/src/types.ts`,
`BlockingCardFrame.tsx`, `custom-settings-window.md`. Shots: `permission`,
`chat-mode-picker`, `chat-question`, `chat-plan-review`.

**Worktrees** (v1). Starting a session in a new worktree, the remembered
preference and resetting it, listing, merging and removing worktrees from the
sidebar. Source: worktree commands in `packages/extension/package.json`,
`packages/extension/src/worktree-picker.ts`. Shots: `new-session-worktree`,
`worktrees-menu`.

**Background work and closing VS Code** (v1). The daemon keeps sessions running
after VS Code quits; idle exit after 45 minutes with no client and no work;
subagent and background tasks in the dock and composer summary; detached jobs and
completion delivery; `SESSIONPLANE_DETACHED_JOBS=0` opt-out; what is not
implemented (terminal log handoff, periodic delivery).
Source: `m3-detached-work.md`, `detached-job-completion-delivery.md`,
`agent-lifecycle.md`, `SECURITY.md` (idle exit). Shots: `background-dock`,
`composer-work-summary`.

**Settings screen** (v1). Opening it (`SessionPlane: Open Settings`), the three
sections (Session defaults, Providers, Environment), scopes (user, workspace,
folder) and which settings allow which, inherited values, Save and Discard,
removing an override, machine-local profile visibility, the native Settings and
JSON alternative.
Source: `custom-settings-window.md`, `packages/extension/src/settings-panel.ts`,
`settings-service.ts`, `packages/webview/src/settings/`, `configuration` in
`packages/extension/package.json`. Shots: `settings`, `settings-providers`,
`settings-environment`, `settings-scope`.

### Reference

**Commands** (v1, generated). Every contributed command with title, where it
appears (Command Palette, sidebar context menu, view title), and a one-line
description. SessionPlane contributes no keybindings, so this page also explains
how to bind a command in VS Code's Keyboard Shortcuts editor.
Source: `contributes.commands`, `contributes.menus` in
`packages/extension/package.json`.

**Settings** (v1, generated). Every `sessionplane.*` setting with type, scope,
default and description, linked to the settings-screen section that edits it.
Source: `contributes.configuration` in `packages/extension/package.json`.

**Environment variables** (v1, hand-written). The user-facing variables only:
`SESSIONPLANE_CLAUDE_EXECUTABLE`, `SESSIONPLANE_CODEX_EXECUTABLE`,
`SESSIONPLANE_HOME`, `SESSIONPLANE_DETACHED_JOBS`, plus the provider credential
variables. Fixture and trace variables in `packages/daemon/src/env.ts` stay out.

**Privacy and data locations** (v1). What is stored under `~/.sessionplane`
(`daemon.json` mode 0600, `daemon.log`, `model-list-cache.json`,
`model-shortlist.json`, read state, jobs), what is read from `~/.claude` and the
Codex home, what is in SecretStorage, network requests SessionPlane itself makes,
no telemetry, how to remove everything.
Source: `SECURITY.md`, `systemArchitecture.md`, `packages/daemon/src/env.ts`.

### Help

**Troubleshooting** (v1). Organized by symptom:
- No sessions or "startup problem" in the sidebar after 45 seconds: check the
  `SessionPlane` Output channel and `~/.sessionplane/daemon.log`.
- CLI not found, signed out, or Codex unavailable.
- Outdated daemon notice and `SessionPlane: Restart Daemon`; restart refused
  while work is running; restart refused when the daemon is newer than the window;
  reloading old windows after an update.
- Legacy state migration refused (`~/.vsagent` still in use).
- Environment or proxy change not taking effect.
- Session status looks stale (refresh behavior and `Refresh Sessions`).
- Reporting a bug: version, build id from `/healthz`, logs with paths and
  transcript content stripped.
Source: `daemon-lifecycle.md`, `state-refresh.md`, `CONTRIBUTING.md`
Troubleshooting, `systemArchitecture.md` (Daemon lifecycle).
Shots: `troubleshoot-output-channel`, `troubleshoot-outdated-daemon` (the second
needs a way to stage a build mismatch in the scratch profile; drop it if that is
not possible with real builds).

**FAQ** (later). Grows from issues: "Does it work without VS Code open?", "Does it
change my Claude history?", "Why don't I see dollar costs for Codex?", "Can I use
it on Windows?".

**Roadmap** (later). Mirrors README "Where this is going"; web and phone clients
get their own section when they exist (section 5).

### Site file layout

Built on the `feature/task-165-docs-site` branch (TASK-165.4); not on `main` until that branch merges.

- `site/` is the Astro Starlight package `@sessionplane/site`, a pnpm workspace
  member sharing the root lockfile. It has `docs:dev`, `docs:build` and
  `docs:preview` scripts and no `build` or `test` script, so `pnpm -r build` and
  `pnpm -r test` skip it. Build with `pnpm --dir site docs:build`; output goes to
  `site/dist` (gitignored).
- `site/astro.config.mjs` sets `site: 'https://sessionplane.sh'` and
  `base: '/docs'` and declares the sidebar, one group per site-map section above.
- Pages are Markdown in `site/src/content/docs/`, one file per site-map page, in
  folders `authentication/`, `harnesses/`, `using/`, `reference/` and `help/`
  (Start pages sit at the top level). Unwritten pages carry their title, a
  one-line description and "This page is not written yet."
- Images stay in `docs/images/`. `site/public/images` is a symlink to it, so pages
  embed `/docs/images/<name>.png` and the README path is unchanged.
- Data files stay in `docs/data/`; generators write into site pages between marker
  comments. The provider table (TASK-165.3) targets
  `site/src/content/docs/authentication/provider-profiles.md`.
- Contributor-only documents live in `contributing/`, outside the site build.
- `site/package.json` lists `cookie` directly, pinned to the exact version Astro
  uses. Astro's prerender bundle in `site/dist` imports `cookie` by bare name, so
  without a direct dependency Node walks up past the repo and can pick up an
  incompatible copy from a parent directory's `node_modules`.

## 3. Generated reference content

Generated content lives in two places: data files under `docs/data/` that people
edit, and output written into Markdown between marker comments, so pages stay
readable as plain Markdown on GitHub and in any doc tool.

```
<!-- generated:harness-matrix:start -->
...table written by the generator...
<!-- generated:harness-matrix:end -->
```

| Output | Source | Generator |
| --- | --- | --- |
| README summary table | `docs/data/harness-features.yaml`, rows flagged `summary: true` | `scripts/docs/generate.mjs harness-matrix` (built, TASK-165.1; `pnpm docs:generate`, `pnpm docs:check`) |
| Full feature matrix page | `docs/data/harness-features.yaml` | same, all rows |
| Per-harness supported/unsupported lists | same, filtered by harness | same |
| Commands reference | `contributes.commands` and `contributes.menus` | `scripts/docs/generate.mjs commands` |
| Settings reference | `contributes.configuration` | `scripts/docs/generate.mjs settings` |
| Shipped provider profiles table (into the Provider profiles page) | `PROVIDER_PRESETS` from the built `@sessionplane/protocol` | `scripts/docs/generate.mjs providers` (built, TASK-165.3; logic in `providers-lib.mjs`; needs `pnpm --filter @sessionplane/protocol build` first and says so when `dist` is missing) |
| Screenshot list for contributors | `docs/data/screenshots.yaml` (section 4) | `scripts/docs/generate.mjs screenshots` |

Feature matrix data. No single place in code defines harness capabilities today.
`AgentProvider` is `'claude' | 'codex'` in `packages/protocol/src/types.ts`;
`DaemonCapabilities` covers daemon features (task tree, detached jobs, model
shortlist), not harness features; per-harness behavior is gated by
`provider === 'codex'` checks in the webview and extension host. A hand-maintained
data file is therefore the practical single source:

```yaml
harnesses:
  - id: claude
    name: Claude Code
    status: supported
  - id: codex
    name: Codex CLI
    status: supported
  - id: copilot
    name: GitHub Copilot
    status: planned
features:
  - id: plan-review
    name: Plan review
    summary: true
    support:
      claude: yes
      codex:
        level: partial
        note: Plan output is shown in the chat, but there is no approve-or-revise plan card.
    evidence: [packages/webview/src/App.tsx, _memory/knowledgeBase/designs/codex-parity.md]
```

The generator validates the file with a zod schema (zod is already a protocol
dependency): every harness has a value for every feature, every `partial` or `no`
has a note, every `evidence` path exists. As built (TASK-165.1), the schema and
rendering live in `scripts/docs/harness-matrix-lib.mjs`, parsing uses the root
`yaml` devDependency, a value is `yes` or `{level, note}`, planned harnesses
(Copilot) carry no per-feature values, and the README block holds the table plus a
generated footnote for every `partial` or `no`, labelled `[^<feature>-<harness>]`.
Moving capability flags into
`@sessionplane/protocol` so the UI and the docs read the same table is a larger
refactor, planned for later (decision 1).

Commands and settings come straight from `packages/extension/package.json`, which
VS Code itself reads, so they cannot disagree with the product. Descriptions for
commands are not in `package.json`; the generator reads optional one-line
descriptions from `docs/data/command-notes.yaml` and fails when a command has none.

Drift check. `scripts/docs/generate.mjs --check` regenerates every block in
memory and exits non-zero, naming the file and block, when the committed text
differs. `pnpm docs:check` runs every generator in `--check` mode (today the
`harness-matrix` and `providers` blocks). The docs build (`pnpm --dir site
docs:build`) runs `starlight-links-validator`, which fails on broken internal links
and anchors. Built on the feature branch (TASK-165.5): `.github/workflows/docs.yml`
runs on pull requests that change `site/` or a generator input (also `docs/images/`,
`scripts/screenshots/`, `README.md` and the lockfile): install, protocol build,
`docs:check`, `screenshots:check` (non-strict), docs build with link check,
typecheck, the docs and screenshot script tests, then uploads `site/dist` as an
artifact. It runs on pull requests and on pushes to `main`, with the same paths
filter. `release.yml` runs `docs:check` after its build and before packaging, so a
release cannot ship a stale generated block. Neither workflow has run on GitHub
yet.

## 4. Screenshots

Reuse. The existing pipeline in `scripts/screenshots/` (documented in
`contributing/screenshots.md`) is the only way doc images get made. It installs the built
VSIX into a scratch VS Code with its own home directory, user-data directory and
daemon, uses cached real Haiku sessions over three demo projects
(`todo-cli`, `word-stats`, `bakery-site`), captures at 2x, scans visible text for
the home path, username and key prefix before each shot, and publishes optimized
PNGs to `docs/images/`. Steps are `sidebar`, `chat`, `hero`, `settings` and the live-only `permission`.

Manifest (built on the feature branch, TASK-165.6). `docs/data/screenshots.yaml`
holds one entry per shot: `name`, `pages` (a list, because most shots appear on
several pages: `README.md` or a site page id such as `using/chat`), `live` (needs a
real session), `harness` (`claude-code` or `codex`), `alt` text, `width` (logical
display width, half the 2x PNG width) and `sources` (globs of UI code that change
its appearance). `scripts/screenshots/manifest-lib.mjs` validates it with zod.
`capture.mjs` keeps only the step functions (`STEP_FUNCTIONS`), takes the `live`
flag and other metadata from the manifest, and refuses to start when the two
disagree. `pnpm screenshots:check` (`check.mjs`, helpers in
`manifest-check-lib.mjs`) fails when a page embeds an image with no manifest entry,
embeds one from a page the entry does not list, or when a listed page has real
content but no embed. An entry whose listed page is still a placeholder ("This page
is not written yet.") is reported as pending and passes unless `--strict` is given;
the page-writing tasks (TASK-165.11 to 165.15 and 165.17) should run it with
`--strict`. Open: whether `screenshots:check` joins `docs:check` and CI
(TASK-165.5). Source globs are not checked for matching files.

Naming and location. `docs/images/<name>.png`, flat, with names prefixed by the
page area (`sidebar-search`, `settings-environment`, `chat-slash`). Existing names
stay. Embeds use the manifest's logical width so 2x images display sharp.

Shots per page. "Cached" runs from recorded demo sessions at no cost; "live" needs
a real session and the API key.

| Step | Page | Mode | Exists |
| --- | --- | --- | --- |
| `hero` | Overview | cached | yes |
| `sidebar` | Getting started, Sidebar | cached | yes |
| `chat` | Getting started, Chat | cached | yes |
| `settings` | Settings | cached | yes |
| `permission` | Getting started, Approvals | live | yes |
| `install-activity-icon` | Install | cached | yes (feature branch) |
| `new-session-folder`, `new-session-worktree`, `new-session-agent`, `new-session-provider` | Getting started, CLI sign-in, Worktrees | cached | yes (feature branch) |
| `sidebar-search`, `sidebar-filter`, `sidebar-context-menu` | Sidebar | cached | yes (feature branch) |
| `worktrees-menu` | Worktrees | cached | yes (feature branch) |
| `chat-slash`, `chat-at-file`, `chat-model-picker`, `chat-mode-picker`, `chat-diff`, `chat-subagent` | Chat, Approvals, Claude Code | cached | no |
| `chat-fork` | Claude Code | cached | no |
| `settings-providers`, `settings-profile-edit`, `settings-profile-advanced`, `settings-environment`, `settings-scope` | Settings, Authentication pages | cached | yes (feature branch; manifest lists only `using/settings-screen` until the authentication pages embed them) |
| `settings-fallback` | Settings | cached | no (held until TASK-31 closes) |
| `chat-question`, `chat-plan-review` | Approvals, Claude Code | live | no |
| `background-dock`, `composer-work-summary` | Background work | live | no |
| `codex-chat`, `codex-commands` | Codex | cached after a Codex recording | no |
| `troubleshoot-output-channel` | Troubleshooting | cached | no |
| `troubleshoot-outdated-daemon` | Troubleshooting | cached, if a mismatch can be staged | no |

Capture sets `window.menuStyle` to `custom` in the scratch profile so context menus
render inside the page where Playwright can capture them (macOS native menus cannot
be captured), and adds a linked worktree `feature/search-filter` to the `todo-cli`
demo project, committed with the demo git identity, so the worktree pickers have an
existing entry. Picker shots are cropped to the quick-input widget, sidebar shots
to the sidebar, and the context-menu shot to the sidebar plus the open menu.
Capture also writes a custom demo profile (`Example Gateway`, an `example.com`
endpoint, no key, placeholder model names) and two plain environment variables into
the scratch user settings, and one workspace override into the first demo project's
`.vscode/settings.json`, so the scope shot shows an override beside an inherited
value. The environment and scope shots are cropped to the table, list shots to
their content, and the sidebar search shot uses a term whose hits stay under the
per-session match limit. The `install-activity-icon` highlight is an outline styled
on the page during the shot.

The demo recorder covers Claude only. Codex shots need `demo-sessions.mjs` to
record Codex sessions into the scratch Codex home, which needs a Codex sign-in or
an OpenAI-compatible key and a privacy scan for that key's prefix. Settings shots
need demo profile settings in the scratch user profile (a custom gateway with an
`example.com` URL and no real key). The demo subagent card needs a recorded
session that delegates to a subagent.

Theme. Ship dark only (VS Code's default theme, as now) for v1. A light variant
is a second run with `workbench.colorTheme` set in the scratch settings, writing
`<name>-light.png`, embedded with a `<picture>` element and
`prefers-color-scheme`. That doubles capture time and image weight, so it waits
for a request.

Refreshing. Capture needs macOS with VS Code installed at the standard path, so
it runs locally. The person or agent whose branch changes UI code listed in a
shot's `sources` runs `pnpm screenshots:capture --only <names>` and commits the
images in the same branch. Cached runs are free and take a few minutes; live runs
cost a few cents of Haiku each. A full refresh before each minor release catches
anything missed. CI capture on a macOS runner is possible later but needs the
scratch VS Code install and, for live steps, a repository secret; it is not needed
for v1.

Reviewing image changes. GitHub's image diff (side by side, swipe, onion skin)
covers review in pull requests. Relative times in the sidebar ("2h ago") change
on every run, so a fresh capture always differs slightly. A small
`scripts/screenshots/diff.mjs` compares new shots against the committed ones
(pixel difference with a mask for known time regions) and skips publishing a shot
whose change is below a threshold, which keeps unchanged shots out of the diff and
the repository history. The docs check also warns (without failing) when a branch
touches a shot's `sources` and leaves its image unchanged.

## 5. Maintenance

Docs change with the code. A user-visible change updates the affected pages,
data files and screenshots in the same branch. That rule goes in four places:

- `AGENTS.md`, in Memory or a new "User documentation" section: user-visible
  changes update `docs/` pages, `docs/data/` files and affected screenshots in the
  same branch, and an implementation brief names the pages to check.
- `.backlog/config.yml` `definition_of_done`: "Update user docs, feature data and
  screenshots affected by the change, or record why none are affected."
- `.github/pull_request_template.md`: a "Docs updated, or not user-visible"
  checkbox next to the existing test checkboxes.
- The page front matter lists `sources` (the source-of-truth paths from section
  2). A script lists the pages whose sources a branch touched, so a reviewer or
  agent knows which pages to reread. It reports; it does not fail the build.

Checks that fail the build: generated-block drift, manifest and image mismatch,
broken internal links, and doc build errors. External links are checked on a
schedule instead, so an outside site going down does not block merges.

Ownership. The maintainer owns the docs; agents write most changes under the
rules above. The orchestrator reviews doc diffs with the code diff.

Versions. Pre-1.0 releases change behavior often. The published site tracks the
latest release; docs merged to `main` for unreleased features carry an
"Unreleased" admonition until the release that ships them, and the release script
checks that no released page still carries one. Versioned docs per release are
not needed before 1.0.

Web and phone clients. Most pages describe concepts that are the same in every
client: sessions, harnesses, providers, approvals, background work, data
locations. When a second client arrives:
- Pages split into shared concept pages and a "Clients" section with one page per
  client (VS Code, web, phone) for installation, layout and client-only features.
- The feature matrix gains a client dimension: harness support stays one table,
  and a second table lists features by client.
- The screenshot manifest gains a `client` field; web shots use a browser driver
  in the same pipeline, with the same scratch daemon and privacy scan.
- Remote and self-hosted deployments get their own install and security pages,
  since the local threat model in `SECURITY.md` no longer covers them.

## 6. Phased plan

Each step is one agent brief of about 40 tool calls. "Tool" marks steps that
depend on the tooling decision; the others produce plain Markdown, scripts or data
that any tool can consume.

| # | Step | Depends on | Tool |
| --- | --- | --- | --- |
| 1 | Feature data file `docs/data/harness-features.yaml`, zod schema, generator for the README summary table with `--check`; replace the README table with a generated block. Verify every cell against code and designs. | none | no |
| 2 | Commands and settings generators from `package.json`, `command-notes.yaml`, output into `docs/reference/commands.md` and `settings.md`. | 1 (generator script) | no |
| 3 | Shipped provider table generator from `PROVIDER_PRESETS`; replace the table in `docs/providers.md`. | 1 | no |
| 4 | Docs site scaffold: config, navigation from section 2, front matter convention, move `docs/providers.md` into the authentication pages as-is, local build command. | tooling decision | yes |
| 5 | Docs workflow on pull requests that change `site/` or generator inputs: build, internal link check, `generate --check`, typecheck and tests, build artifact. Add `generate --check`, docs build and deploy to `release.yml`. | 1, 4 | yes (build command) |
| 6 | Screenshot manifest `docs/data/screenshots.yaml`; `capture.mjs` reads it; manifest-versus-pages check. No new shots. | 4 | no |
| 7 | Cached shots, batch A: install icon, new-session pickers, sidebar search, filter and context menu, worktrees menu. | 6 | no |
| 8 | Cached shots, batch B: settings sections with demo profile settings, scope view, chat composer (slash, `@`-file, model and mode pickers, diff, subagent, fork). May need a new demo recording with a subagent. | 6 | no |
| 9 | Live shots: question card, plan review, background dock and composer summary. | 6 | no |
| 10 | Codex demo recording and Codex shots (deferred: decision 4). | 6 | no |
| 11 | Pages: Overview, Install, Getting started. | 4, 7 | admonition syntax |
| 12 | Pages: authentication cluster (overview, CLI sign-in, provider profiles, gateways and proxies, environment and secrets, no fallback page until TASK-31 closes). | 3, 4, 8 | admonition and tab syntax |
| 13 | Pages: feature support, Claude Code, Codex, harness template. | 1, 4, 8, 10 | yes |
| 14 | Pages: sidebar, chat, approvals, worktrees, background work. | 4, 7, 8, 9 | admonition syntax |
| 15 | Pages: settings screen, environment variable reference, privacy and data locations. | 2, 4, 8 | admonition syntax |
| 16 | Page: troubleshooting; move the `CONTRIBUTING.md` troubleshooting section and leave a link. | 4 | admonition syntax |
| 17 | README handoff: trim to the sections in section 1, link to the published site. Rules: `AGENTS.md`, backlog definition of done, PR template, sources-to-pages report script. | 5, 11 to 16 | no |
| 18 | Publish: GitHub Pages deploy from `release.yml`, `sessionplane.sh/docs`. | tooling decision, 5 | yes |
| later | Image diff script with time masks; light theme variant; FAQ; Copilot page when it reaches main; capability flags in protocol. | as noted | mixed |

Steps 1 to 3 and 6 to 10 can start before the tooling decision. Steps 7, 8 and 9
touch `capture.mjs` and must run in sequence; steps 11 to 16 touch separate pages
and can run in parallel once the scaffold exists.

## 7. Decisions (TASK-164)

1. Feature matrix source: a hand-maintained YAML data file with evidence paths
   now; capability flags in `@sessionplane/protocol` later.
2. First public release scope: Install, Getting started, the authentication
   pages, the harness pages (with the feature matrix) and Troubleshooting. The
   other v1 pages follow.
3. The pull-request docs workflow runs typecheck and tests as well, and runs only
   when the pull request changes `site/` or the inputs to generated pages (see the
   tooling design).
4. Codex screenshots are skipped for now; step 10 waits until Codex demo
   recording exists.
5. Screenshots are dark theme only.
6. Fallback on quota errors is left out of the docs until TASK-31 closes, and
   the overstated description in `docs/providers.md` is corrected now.
7. The site tracks the latest release, with "Unreleased" notices for merged work;
   docs build and publish run in the tag-push release workflow.
8. Contributor material such as `docs/codex-acceptance.md` moves out of `docs/`
   to a directory the doc build excludes.

Site source lives in a top-level `site/`, published at `sessionplane.sh/docs`.
Paths in this design under `docs/` for pages, data files and images are
provisional; the scaffold step (step 4) fixes the layout under `site/`, keeping
the README hero image reachable from the README.

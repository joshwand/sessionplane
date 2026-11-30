# Images, diagrams and file path links in chat Markdown

Tracked by TASK-127 and its subtasks. Chat Markdown (`packages/webview/src/markdown.tsx`)
renders agent text with `marked` and a dedicated DOMPurify instance. Agent text may be
prompt-injected, so media rendering assumes hostile input.

## Local and data: images (shipped, TASK-127.1)

- A marked `image` renderer (`webview/src/markdown-images.ts`) classifies each source:
  - `data:image/(png|jpeg|gif|webp|svg+xml)` renders directly.
  - `http(s)` renders as alt text plus a link and is never fetched (pending TASK-127.3).
  - Any other URL scheme, or a protocol-relative `//` source, gets a placeholder.
  - Everything else, including Windows drive paths such as `C:\x.png`, is a file path.
- File paths go to the extension host as a `readImage {requestId, path}` message. The
  chat panel resolves them like `openFile`: absolute paths as-is, relative paths
  against the session root. `extension/src/image-reader.ts` refuses network paths
  (`\\` or `//`), resolves symlinks with `realpath` and checks the image extension on
  the real path, caps the file at 10 MB, and replies `imageResult` with a data: URI or
  a reason. The CSP (`img-src <cspSource> data:`) and `localResourceRoots` are
  unchanged; absolute paths outside the workspace are allowed because agents write
  images to temporary directories.
- The webview keeps a module-level cache per panel (one panel per session). Each image
  is requested once and emitted from the cache on later parses, so streaming deltas do
  not flicker. Requests are posted from an effect, not during parse. Only Markdown
  components whose last parse referenced a path re-render when it resolves. The cache
  evicts least-recently-used entries past 64 MB of data-URI text.
- Failures retry on a render after 2 s; unanswered requests expire after 10 s. A
  failure placeholder is a keyboard-accessible retry control.
- A DOMPurify `afterSanitizeAttributes` hook removes `src` and `srcset` from any `<img>`
  whose source is not a data image URI, so raw HTML images are not requested even
  without the CSP. TASK-127.3 extends this hook for allow-listed hosts.

## Mermaid diagrams (shipped, TASK-127.2)

- `webview/src/markdown-mermaid.ts` follows the image pattern. A marked `code` renderer
  treats a ```mermaid fence as closed only when its last line is a closing fence of the
  same character, at least as long, indented at most three spaces. An open fence while
  streaming renders as an ordinary code block and is never sent to mermaid.
- Mermaid 12 loads through `import('mermaid')`, a separate chunk set (about 4 MB
  minified across chunks, the largest being the elk layout engine) that loads only
  when a closed mermaid fence first appears. The built output uses no `eval` or
  `new Function`, so the CSP (`script-src` nonce plus `'strict-dynamic'`) is unchanged.
- Renders run one at a time with `securityLevel: 'strict'`, a 10 s timeout, and
  `secure` extended with `themeCSS`, `themeVariables` and `fontFamily` so `%%{init}%%`
  directives cannot inject CSS. Theme is `default` for VS Code light themes and `dark`
  otherwise; a body-class observer re-renders referenced diagrams on theme change.
  At most 20 diagrams render per Markdown view; further ones stay code with a note.
  A failed chunk load resets the loader and retries on the next render.
- Results (SVG or error) are cached by theme plus source hash with a size cap;
  entries referenced by mounted views are pinned and not evicted. Later deltas re-emit
  the cached SVG synchronously, so diagrams do not flicker while streaming.
- Each SVG is sanitized once by a separate DOMPurify instance (SVG and HTML profiles,
  `foreignObject` allowed) with the same image-source hook as chat text, plus removal
  of non-data SVG `<image>` links. The main sanitize config is unchanged. Placeholders
  carry a per-load random token; a purifier hook drops `data-mermaid-*` attributes
  without it, and SVGs are swapped in on a parsed DOM after sanitizing, so agent markup
  cannot place a diagram.
- Invalid source shows the code block and the parse error.

## Remote images (shipped, TASK-127.3 and TASK-127.4)

- Setting `sessionplane.remoteImageHosts` (machine scope, so a repository's workspace
  settings cannot add hosts; default empty). Entries are bare hostnames or `*.host`
  wildcards matching subdomains, with at least two labels after `*.`. Schemes, ports,
  paths, a lone `*`, IP literals, `localhost` and `*.localhost` are ignored with a log
  line (`extension/src/remote-image-hosts.ts`).
- The extension host fetches remote images (`extension/src/remote-image-fetch.ts`) on a
  `fetchImage {requestId, url}` message and answers with the same `imageResult` as local
  reads, as a data: URI. The chat CSP stays `img-src cspSource data:`; no webview ever
  contacts a remote host, so setting changes apply to open tabs immediately with no
  webview reload.
- Host policy, re-checked against the current setting on every request: https only,
  default port only, no credentials in the URL, at most 3 redirects with each hop
  re-checked, a 10 s timeout covering redirects and body, a 10 MB cap by
  Content-Length and by streamed bytes, Content-Type limited to png, jpeg, gif, webp and
  svg+xml, no credentials sent. At most 4 fetches run at once across panels; queued
  requests for closed panels are dropped without fetching.
- The webview receives the validated list on `ready` and on each change, as a
  rendering hint. Allowed https Markdown images go through the same cache, retry and
  placeholder machinery as local images; the allowlist is checked before the cache, so
  removing a host turns cached images back into links. Other remote images, http
  images, and raw HTML `<img src>` with any non-data source are never requested (the
  purifier hook keeps only data image sources, strips `srcset`, and removes `<source>`).
- A listed host can receive whatever an agent encodes in an image URL, and a wildcard
  entry trusts whoever controls DNS under it; the setting description says so.

## File path links in prose (shipped, TASK-137)

Agents often mention files and directories without making them Markdown links.
Those mentions become links only when the extension host confirms the target exists
in the project or under the home directory.

- `webview/src/markdown-paths.ts` walks the text nodes of the sanitized HTML, after
  mermaid injection, and skips text inside `a`, `pre`, `svg` and image placeholders.
  A candidate contains a `/` or is a bare filename with an alphabetic extension, made
  of `[\w.@+~-]` characters, so paths with spaces or `%` are not detected. Trailing
  punctuation and a `:line` or `:line:col` suffix are stripped before lookup. One
  trailing `/` is also stripped from the candidate (so `dir/` and `dir` share a cache
  entry and a lookup) but stays in the displayed link text. A trailing-slash token
  needs a word character before the slash, so `/`, `../` and `./` are not candidates.
- Candidates are posted in batches of up to 100 as `resolvePaths {requestId, paths}`.
  The chat panel calls `extension/src/resolve-paths.ts` with the session root. That
  module checks at most 200 unique candidates (16 at a time) and rejects UNC and
  URL-style locations. It expands a leading `~` or `~/` to the home directory
  (`~user/...` never resolves), resolves other relative paths against the root, and
  accepts only regular files and directories whose realpath lies inside the root's realpath or the
  home directory's realpath. Agents often write output to sibling directories under
  home, so home is in scope; `.gitignore` is not consulted. The reply is
  `pathsResolved {requestId, resolved}`, mapping each candidate to its absolute
  (non-realpath) path. If the root is unknown or unreadable, or the check throws, the
  reply is `pathsResolved {requestId, unavailable: true}` instead.
- The webview cache is module-level, so it lasts for one panel, which serves one
  session. Each entry is pending, resolved or missing. Missing entries are re-queried
  on a render after 10 s (`MISSING_RETRY_MS`), so files created later and complete
  tokens from streamed text still link. An `unavailable` reply leaves its candidates
  uncached. A reply bumps a version counter that re-renders Markdown components.
- An inline `code` element whose whole text is a verified path is wrapped in the
  anchor; otherwise only the matched text is wrapped. The href is the URI-encoded
  absolute path plus any `:line[:col]` suffix. The anchor is opened by the existing
  click handler through `openFile`; the column is dropped.
- A click on a directory link goes through the same `openFile` message. The chat
  panel (`openFileOrDirectory`) stats the target; a directory is shown by
  `extension/src/directory-pick.ts` as a `showQuickPick` of its entries, with
  subdirectories first (`$(folder) name/`) and then files (`$(file) name`), each
  group sorted by name with numeric collation. Entries are classified by following
  symlinks; entries that cannot be stat'ed are skipped, hidden files are listed, and
  an empty directory shows an empty pick. A picked file opens through `openFile`; a
  picked subdirectory shows its own pick. Every listed directory and every picked file
  must have a realpath inside the session root or home (`isWithinProjectOrHome` in
  `resolve-paths.ts`), so symlinks cannot lead out; otherwise a warning is shown.
- Windows drive paths are not linkified, because the click handler only opens hrefs
  that start with `/`.

## Remaining

- Live check in a VS Code chat panel for all of the above (local image load, mermaid
  chunk load under the CSP and theme switching, allow-listed remote image fetch, file
  path links in prose).
- Whether the extension host's patched global `fetch` honors VS Code proxy settings is
  unconfirmed; test behind a proxy.

# Images and diagrams in chat Markdown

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
  unminified across chunks, the largest being the elk layout engine) that loads only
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

## Remote images (planned, TASK-127.3)

Remote http(s) images load only from a user-maintained host allowlist setting (empty by
default); the CSP `img-src` admits exactly those hosts. Other remote images stay links.

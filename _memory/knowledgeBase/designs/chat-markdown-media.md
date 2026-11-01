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

## Mermaid diagrams (in progress, TASK-127.2)

Approved approach: lazy-loaded mermaid chunk, `securityLevel: 'strict'`, theme from the
VS Code light/dark body class. A streaming fence shows as code until its closing fence
arrives, then renders; rendered SVG is cached by source and theme so later deltas do
not re-render. Invalid source shows the code and the parse error.

## Remote images (planned, TASK-127.3)

Remote http(s) images load only from a user-maintained host allowlist setting (empty by
default); the CSP `img-src` admits exactly those hosts. Other remote images stay links.

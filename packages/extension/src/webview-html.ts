// The HTML document both webviews load: the chat panel and the sessions
// sidebar differ only in which bundle entry they mount, so the CSP, the nonce
// and the resource wiring live here rather than in each host.

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import * as vscode from 'vscode';


/** Directory the built webview bundles are copied into by the extension build. */
export const WEBVIEW_DIST_DIR = join('dist', 'webview');

/** Bundle entries the webview build emits, one per hosted view. */
export type WebviewEntry = 'main' | 'sidebar' | 'settings';

/** Bytes of randomness behind a script nonce. */
const NONCE_BYTES = 16;

/**
 * Document for one webview entry.
 *
 * The bundles are ES modules (two entries share hashed chunks, which only a
 * module graph can resolve), so the script tag is `type="module"`. The nonce
 * authorizes the entry tag, and 'strict-dynamic' extends that authorization to
 * everything the entry itself loads — the hashed chunks it imports, which are
 * fetched by URL and carry no nonce of their own. 'strict-dynamic' must stay:
 * without it the chunk imports depend on nonce inheritance through the module
 * graph, and the alternative of listing webview.cspSource in script-src would
 * let any injected `<script src>` under localResourceRoots run without a nonce
 * — that is the whole extension dist, and this same CSP serves the chat panel,
 * which renders sanitized markdown. A source expression next to
 * 'strict-dynamic' is ignored by the browser anyway.
 *
 * img-src is the extension's own resources and data URIs: remote images reach
 * the webview as data URIs fetched by the extension host.
 *
 * 'unsafe-inline' styles: the bundle injects its stylesheet at runtime. The
 * stylesheet link is emitted only when the file exists, so a partial build
 * renders the app rather than a broken document.
 */
export function webviewHtml(
  webview: vscode.Webview,
  context: vscode.ExtensionContext,
  entry: WebviewEntry,
): string {
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.file(context.asAbsolutePath(join(WEBVIEW_DIST_DIR, `${entry}.js`))),
  );
  const cssPath = context.asAbsolutePath(join(WEBVIEW_DIST_DIR, `${entry}.css`));
  const styleLink = existsSync(cssPath)
    ? `<link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.file(cssPath))}" />`
    : '';
  const imgSrc = `${webview.cspSource} data:`;
  const nonce = randomBytes(NONCE_BYTES).toString('hex');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' 'strict-dynamic'; img-src ${imgSrc};" />
  ${styleLink}
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

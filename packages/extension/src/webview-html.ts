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
export type WebviewEntry = 'main' | 'sidebar';

/** Bytes of randomness behind a script nonce. */
const NONCE_BYTES = 16;

/**
 * Document for one webview entry.
 *
 * The bundles are ES modules (two entries share hashed chunks, which only a
 * module graph can resolve), so the script tag is `type="module"`. The nonce
 * authorizes the entry tag; the shared chunks it imports are fetched by URL,
 * which no nonce can cover, so the webview's own resource origin is in
 * script-src as well. That origin serves nothing but this extension's dist
 * directory, which localResourceRoots already confines the webview to.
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
  const nonce = randomBytes(NONCE_BYTES).toString('hex');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; img-src ${webview.cspSource} data:;" />
  ${styleLink}
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

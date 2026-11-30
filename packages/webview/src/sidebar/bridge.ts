// Typed postMessage bridge between the sidebar webview view and the extension
// host. Separate from the chat panel's bridge: the two webviews carry
// different traffic, and each acquires its own vscode api handle.

// The message unions themselves are defined once, in @sessionplane/session-view, and
// both ends of the bridge compile against that one definition.
import type { SidebarHostMessage, SidebarViewMessage } from '@sessionplane/session-view';

export type { SidebarHostMessage, SidebarViewMessage };

interface VsCodeApi {
  postMessage(message: SidebarViewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

export function sidebarVscodeApi(): VsCodeApi {
  if (api === undefined) {
    api =
      typeof acquireVsCodeApi === 'function'
        ? acquireVsCodeApi()
        : { postMessage: (m) => console.log('postMessage', m) }; // dev harness in a plain browser
  }
  return api;
}

export function onSidebarHostMessage(handler: (message: SidebarHostMessage) => void): () => void {
  const listener = (event: MessageEvent): void => {
    handler(event.data as SidebarHostMessage);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

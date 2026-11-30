import type { SettingsHostMessage, SettingsViewMessage } from '@sessionplane/session-view';

export type { SettingsHostMessage, SettingsViewMessage };

interface VsCodeApi { postMessage(message: SettingsViewMessage): void; }
declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

export function settingsVscodeApi(): VsCodeApi {
  if (api === undefined) api = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: () => undefined };
  return api;
}

export function onSettingsHostMessage(handler: (message: SettingsHostMessage) => void): () => void {
  const listener = (event: MessageEvent) => handler(event.data as SettingsHostMessage);
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

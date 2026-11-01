// The user's allowlist of hosts the chat webview may load Markdown images from.

import * as vscode from 'vscode';

/** Configuration section and key holding the allowlist. */
export const REMOTE_IMAGE_HOSTS_SECTION = 'vsagent';
export const REMOTE_IMAGE_HOSTS_KEY = 'remoteImageHosts';
export const REMOTE_IMAGE_HOSTS_SETTING = `${REMOTE_IMAGE_HOSTS_SECTION}.${REMOTE_IMAGE_HOSTS_KEY}`;

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
/** A dotted hostname with at least one dot-free label, optionally led by `*.` for subdomains. */
const HOSTNAME_PATTERN = new RegExp(`^(?:\\*\\.)?${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);

/** A wildcard needs at least this many labels after `*.`, so `*.com` and `*.io` are refused. */
const MIN_WILDCARD_LABELS = 2;

/** Lower-cased host if the entry is a bare hostname or `*.hostname`; otherwise undefined. */
export function normalizeRemoteImageHost(entry: unknown): string | undefined {
  if (typeof entry !== 'string') return undefined;
  const host = entry.trim().toLowerCase();
  if (!HOSTNAME_PATTERN.test(host)) return undefined;
  if (host.startsWith('*.') && host.slice(2).split('.').length < MIN_WILDCARD_LABELS) return undefined;
  return host;
}

/** Valid, de-duplicated hosts from a raw setting value; rejected entries go to `onInvalid`. */
export function validRemoteImageHosts(raw: unknown, onInvalid?: (entry: unknown) => void): string[] {
  if (!Array.isArray(raw)) return [];
  const hosts = new Set<string>();
  for (const entry of raw) {
    const host = normalizeRemoteImageHost(entry);
    if (host === undefined) onInvalid?.(entry);
    else hosts.add(host);
  }
  return [...hosts];
}

/** Hosts present in both lists. */
export function intersectRemoteImageHosts(a: readonly string[], b: readonly string[]): string[] {
  const allowed = new Set(b);
  return a.filter((host) => allowed.has(host));
}

/** CSP img-src source expressions (https only) for the given validated hosts. */
export function remoteImageCspSources(hosts: readonly string[]): string[] {
  return hosts.map((host) => `https://${host}`);
}

/** Reads the setting at the user/machine level; workspace values are ignored by the setting's scope. */
export function readRemoteImageHosts(log: (message: string) => void): string[] {
  const raw = vscode.workspace.getConfiguration(REMOTE_IMAGE_HOSTS_SECTION).get<unknown>(REMOTE_IMAGE_HOSTS_KEY);
  return validRemoteImageHosts(raw, (entry) => log(`ignoring invalid ${REMOTE_IMAGE_HOSTS_SETTING} entry: ${JSON.stringify(entry)}`));
}

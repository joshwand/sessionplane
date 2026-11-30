// The user's allowlist of hosts the extension host may fetch Markdown images from for the chat webview.

import * as vscode from 'vscode';

/** Configuration section and key holding the allowlist. */
export const REMOTE_IMAGE_HOSTS_SECTION = 'sessionplane';
export const REMOTE_IMAGE_HOSTS_KEY = 'remoteImageHosts';
export const REMOTE_IMAGE_HOSTS_SETTING = `${REMOTE_IMAGE_HOSTS_SECTION}.${REMOTE_IMAGE_HOSTS_KEY}`;

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
/** A dotted hostname with at least one dot-free label, optionally led by `*.` for subdomains. */
const HOSTNAME_PATTERN = new RegExp(`^(?:\\*\\.)?${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);

const IPV4_LITERAL = /^\d+(?:\.\d+){3}$/;
const LOCALHOST = 'localhost';

/** A wildcard needs at least this many labels after `*.`, so `*.com` and `*.io` are refused. */
const MIN_WILDCARD_LABELS = 2;

/** Lower-cased host if the entry is a bare hostname or `*.hostname`; otherwise undefined. */
export function normalizeRemoteImageHost(entry: unknown): string | undefined {
  if (typeof entry !== 'string') return undefined;
  const host = entry.trim().toLowerCase();
  if (!HOSTNAME_PATTERN.test(host)) return undefined;
  const bare = host.startsWith('*.') ? host.slice(2) : host;
  if (IPV4_LITERAL.test(bare) || bare === LOCALHOST || bare.endsWith(`.${LOCALHOST}`)) return undefined;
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

/** True when the URL is https and its parsed hostname equals a listed host or is a subdomain of a `*.` entry. */
export function isAllowedRemoteImageUrl(url: URL, hosts: readonly string[]): boolean {
  if (url.protocol !== 'https:') return false;
  const hostname = url.hostname.toLowerCase();
  return hosts.some((entry) => (entry.startsWith('*.') ? hostname.endsWith(entry.slice(1)) && hostname.length > entry.length - 1 : hostname === entry));
}

/** Reads the setting at the user/machine level; workspace values are ignored by the setting's scope. */
export function readRemoteImageHosts(log: (message: string) => void): string[] {
  const raw = vscode.workspace.getConfiguration(REMOTE_IMAGE_HOSTS_SECTION).get<unknown>(REMOTE_IMAGE_HOSTS_KEY);
  return validRemoteImageHosts(raw, (entry) => log(`ignoring invalid ${REMOTE_IMAGE_HOSTS_SETTING} entry: ${JSON.stringify(entry)}`));
}

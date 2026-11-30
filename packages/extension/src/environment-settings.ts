// Environment settings are launch-time overlays. Plain values live in VS Code
// configuration; secret references name values in SecretStorage, so no secret
// itself reaches settings, globalState, diagnostics, or a profile definition.

import type { ConfigurationReader } from './preferences.js';
import type { ProfileSecretStore } from './profile-secrets.js';

/** Config keys relative to the `sessionplane` section. */
export const SESSION_ENV_KEY = 'env';
export const SESSION_ENV_SECRETS_KEY = 'envSecrets';

/** Keeps generic environment-secret references separate from profile API keys. */
export const ENVIRONMENT_SECRET_PREFIX = 'sessionplane.environment.';

export type EnvironmentMap = Record<string, string>;

export type EnvironmentResolution =
  | { ok: true; env?: EnvironmentMap }
  | { ok: false; error: string };

export interface ParsedEnvironmentMap {
  ok: true;
  values: EnvironmentMap;
}

export interface InvalidEnvironmentMap {
  ok: false;
  error: string;
}

const ENVIRONMENT_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The SecretStorage key for a user-configured environment-secret reference. */
export function environmentSecretKey(reference: string): string {
  return `${ENVIRONMENT_SECRET_PREFIX}${reference}`;
}

/** Store a non-blank environment secret without ever placing it in settings. */
export async function setEnvironmentSecret(
  secrets: ProfileSecretStore,
  reference: string,
  value: string,
): Promise<void> {
  const name = normalizedReference(reference);
  if (name === undefined) throw new Error('Environment secret reference cannot be empty');
  if (value === '') throw new Error('Environment secret cannot be empty');
  if (value.includes('\0')) throw new Error('Environment secret cannot contain a NUL character');
  // Unlike API keys, an environment value may intentionally have leading or
  // trailing whitespace (or a newline). Store exactly what the user supplied.
  await secrets.store(environmentSecretKey(name), value);
}

/** Remove a configured environment secret; its reference remains harmless in settings. */
export async function clearEnvironmentSecret(
  secrets: ProfileSecretStore,
  reference: string,
): Promise<void> {
  const name = normalizedReference(reference);
  if (name === undefined) throw new Error('Environment secret reference cannot be empty');
  await secrets.delete(environmentSecretKey(name));
}

/** Resolve the cwd-scoped plain and SecretStorage-backed session environment. */
export function resolveSessionEnvironment(
  config: ConfigurationReader,
  secrets: ProfileSecretStore,
): Promise<EnvironmentResolution> {
  return resolveEnvironmentLayer(
    config.get<unknown>(SESSION_ENV_KEY),
    config.get<unknown>(SESSION_ENV_SECRETS_KEY),
    secrets,
    'sessionplane.env',
  );
}

/** Resolve a selected profile's plain map plus its unpersisted secret references. */
export function resolveProfileEnvironment(
  profile: { id: string; env?: Readonly<EnvironmentMap> },
  rawSecretReferences: unknown,
  secrets: ProfileSecretStore,
): Promise<EnvironmentResolution> {
  return resolveEnvironmentLayer(profile.env, rawSecretReferences, secrets, `provider profile '${profile.id}' env`);
}

/** Resolve one layer; secret references deliberately override literal values in that layer. */
export async function resolveEnvironmentLayer(
  rawValues: unknown,
  rawSecretReferences: unknown,
  secrets: ProfileSecretStore,
  label: string,
): Promise<EnvironmentResolution> {
  const values = parseEnvironmentMap(rawValues, `${label} values`, false);
  if (!values.ok) return values;
  const references = parseEnvironmentMap(rawSecretReferences, `${label} secret references`, true);
  if (!references.ok) return references;

  const resolved = new Map(Object.entries(values.values));
  for (const [variable, reference] of Object.entries(references.values)) {
    const name = normalizedReference(reference);
    if (name === undefined) {
      return { ok: false, error: `${label} secret reference for ${variable} must be a non-empty string` };
    }
    const secret = await secrets.get(environmentSecretKey(name));
    if (secret === undefined || secret === '' || secret.includes('\0')) {
      return { ok: false, error: `${label} secret for ${variable} is not configured` };
    }
    resolved.set(variable, secret);
  }
  return resolved.size === 0 ? { ok: true } : { ok: true, env: Object.fromEntries(resolved) };
}

/** Parse a profile's plain env map with the same validation as session env. */
export function parsePlainEnvironmentMap(
  value: unknown,
  label: string,
): ParsedEnvironmentMap | InvalidEnvironmentMap {
  return parseEnvironmentMap(value, label, false);
}

/** Combine resolved layers without mutating either input; later layers win. */
export function mergeEnvironmentLayers(
  ...layers: ReadonlyArray<Readonly<EnvironmentMap> | undefined>
): EnvironmentMap | undefined {
  const merged = new Map<string, string>();
  for (const layer of layers) {
    if (layer !== undefined) for (const [key, value] of Object.entries(layer)) merged.set(key, value);
  }
  return merged.size === 0 ? undefined : Object.fromEntries(merged);
}

function parseEnvironmentMap(
  value: unknown,
  label: string,
  requireNonemptyValues: boolean,
): ParsedEnvironmentMap | InvalidEnvironmentMap {
  if (value === undefined) return { ok: true, values: {} };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: `${label} must be an object mapping environment variable names to strings` };
  }
  const parsed: [string, string][] = [];
  for (const [variable, raw] of Object.entries(value)) {
    if (!ENVIRONMENT_VARIABLE.test(variable)) {
      return { ok: false, error: `${label} has an invalid environment variable name` };
    }
    if (
      typeof raw !== 'string' ||
      raw.includes('\0') ||
      (requireNonemptyValues && normalizedReference(raw) === undefined)
    ) {
      return { ok: false, error: `${label} must map environment variable names to ${requireNonemptyValues ? 'non-empty ' : ''}strings` };
    }
    parsed.push([variable, raw]);
  }
  return { ok: true, values: Object.fromEntries(parsed) };
}

function normalizedReference(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' || trimmed.includes('\0') ? undefined : trimmed;
}

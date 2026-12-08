import { COPILOT_PROXY_TRANSPORT, effectiveCredentialEnvVar, type AgentProvider, type ProviderProfile } from "@sessionplane/protocol";

/**
 * The credential variable the profile uses for `harness`, defaulting to the
 * profile's first harness when none is known. Never empty.
 */
export function profileCredentialVar(
  profile: ProviderProfile,
  harness: AgentProvider = profile.harnesses[0] ?? "claude",
): string {
  return effectiveCredentialEnvVar(profile, harness);
}

/** The narrow slice of VS Code SecretStorage used by provider profiles. */
export interface ProfileSecretStore {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

export type ProfileCredentialSource = "secret" | "environment" | "missing" | "none";

export interface ResolvedProfileCredential {
  /**
   * Only a stored secret is returned. Environment values stay in the process
   * environment and are resolved by the daemon, so callers cannot
   * accidentally copy them into settings, state, or diagnostic output.
   */
  secret?: string;
  source: ProfileCredentialSource;
}

export interface ProfileCredentialStatus {
  source: ProfileCredentialSource;
  /** User-facing source description that never includes the credential. */
  description: string;
}

/**
 * Resolve the credential source using the same precedence as the daemon:
 * SecretStorage first, then the profile's named ambient environment variable.
 */
export async function resolveProfileCredential(
  secrets: ProfileSecretStore,
  profile: ProviderProfile,
  ambient: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ResolvedProfileCredential> {
  // A noAuth profile needs no credential at all; the daemon sends a fixed
  // placeholder, so there is nothing to look up in SecretStorage or the
  // environment, and nothing here is ever a secret.
  if (profile.noAuth || profile.transport === COPILOT_PROXY_TRANSPORT) return { source: "none" };
  const stored = await secrets.get(profile.id);
  if (stored !== undefined && stored !== "")
    return { secret: stored, source: "secret" };

  const fromEnvironment = ambient[profileCredentialVar(profile)];
  if (fromEnvironment !== undefined && fromEnvironment !== "") {
    return { source: "environment" };
  }
  return { source: "missing" };
}

/** Resolve a display-safe account of where this profile gets its credential. */
export async function profileCredentialStatus(
  secrets: ProfileSecretStore,
  profile: ProviderProfile,
  ambient: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ProfileCredentialStatus> {
  const { source } = await resolveProfileCredential(secrets, profile, ambient);
  if (source === "secret") {
    return { source, description: "Stored securely in VS Code" };
  }
  if (source === "environment") {
    return {
      source,
      description: `Environment variable ${profileCredentialVar(profile)}`,
    };
  }
  if (source === "none") {
    return { source, description: "No authentication required" };
  }
  return {
    source,
    description: `Missing (store a key or set ${profileCredentialVar(profile)})`,
  };
}

/** Store a non-blank profile key under the profile id. */
export async function setProfileSecret(
  secrets: ProfileSecretStore,
  profile: Pick<ProviderProfile, "id">,
  value: string,
): Promise<void> {
  const normalized = value.trim();
  if (normalized === "") throw new Error("API key cannot be empty");
  await secrets.store(profile.id, normalized);
}

/** Remove only the stored key; any ambient environment fallback remains. */
export async function clearProfileSecret(
  secrets: ProfileSecretStore,
  profile: Pick<ProviderProfile, "id">,
): Promise<void> {
  await secrets.delete(profile.id);
}

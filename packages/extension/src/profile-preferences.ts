// Provider-profile settings are deliberately resolved outside extension.ts so
// malformed values in settings.json can be handled and tested as plain data.

import {
  PROVIDER_PRESETS,
  isHttpUrl,
  isValidContextLength,
  parseModelPricing,
  parseModelUnavailable,
  modelIdFor,
  validateProfile,
  withCatalogOverrides,
  type AgentProvider,
  type ModelCatalogEntry,
  type ModelDiscoveryConfig,
  type ProviderProfile,
} from "@sessionplane/protocol";

import { copilotPresetVisible } from "./copilot-inference.js";
import { parsePlainEnvironmentMap } from "./environment-settings.js";

import {
  DEFAULT_MODEL_KEYS,
  resolveDefaultModel,
  type ConfigurationReader,
} from "./preferences.js";

export const PROFILE_DEFINITIONS_KEY = "providerProfiles";
export const DISABLED_PROFILE_IDS_KEY = "disabledProviderProfiles";

/** Tolerate malformed external settings without losing valid disabled IDs. */
export function parseDisabledProfileIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string")
    .map((id) => id.trim()).filter(Boolean))];
}

export function getDisabledProfileIds(config: ConfigurationReader): string[] {
  const inspected = config.inspect<unknown>(DISABLED_PROFILE_IDS_KEY);
  return parseDisabledProfileIds(inspected === undefined
    ? config.get<unknown>(DISABLED_PROFILE_IDS_KEY)
    : inspected.globalValue ?? inspected.defaultValue);
}

export function disabledProfileSelectionError(profileId: string): string {
  return `Provider profile '${profileId}' is disabled on this machine. Re-enable it in SessionPlane Settings or explicitly choose another provider.`;
}

export const PRIMARY_PROFILE_KEYS: Readonly<Record<AgentProvider, string>> = {
  claude: "claude.primaryProfile",
  codex: "codex.primaryProfile",
};

export const FALLBACK_PROFILE_KEYS: Readonly<Record<AgentProvider, string>> = {
  claude: "claude.fallbackProfiles",
  codex: "codex.fallbackProfiles",
};

export interface ResolvedProfilePreferences {
  /** All valid shipped and user-defined profiles, after user overrides. */
  profiles: readonly ProviderProfile[];
  /** Visibility only: definitions and saved references remain valid for resume/repair. */
  disabledProfileIds: readonly string[];
  /** Absent means retain the harness's existing CLI authentication. */
  primaryProfile?: ProviderProfile;
  /** Valid, compatible profiles in configured order, with duplicates removed. */
  fallbackProfiles: readonly ProviderProfile[];
  /** Model to pass to sessions.create. */
  model?: string;
  /** Safe, user-facing diagnostics; never contain credential values. */
  warnings: readonly string[];
}

type ProfileRecord = Record<string, unknown>;

function isRecord(value: unknown): value is ProfileRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonemptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    return undefined;
  return value.map((item) => item.trim()).filter(Boolean);
}

/** Optional catalog metadata, keeping only the valid fields; a malformed field is omitted, not rejected. */
export function catalogMetadata(item: ProfileRecord): Pick<ModelCatalogEntry, 'contextLength' | 'pricing' | 'unavailable'> {
  const pricing = parseModelPricing(item.pricing);
  const unavailable = parseModelUnavailable(item.unavailable);
  return {
    ...(isValidContextLength(item.contextLength) ? { contextLength: item.contextLength } : {}),
    ...(pricing !== undefined ? { pricing } : {}),
    ...(unavailable !== undefined ? { unavailable } : {}),
  };
}

function catalogEntries(value: unknown): ModelCatalogEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: ModelCatalogEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const id = nonemptyString(item.id);
    const canonical = nonemptyString(item.canonical);
    if (id === undefined || canonical === undefined) return undefined;
    const displayName = nonemptyString(item.displayName);
    entries.push({
      id,
      canonical,
      ...(displayName !== undefined ? { displayName } : {}),
      ...catalogMetadata(item),
    });
  }
  return entries;
}

function harnesses(value: unknown): AgentProvider[] | undefined {
  const values = stringArray(value);
  if (
    values === undefined ||
    !values.every((item) => item === "claude" || item === "codex")
  ) {
    return undefined;
  }
  return values as AgentProvider[];
}

function harnessUrls(
  value: unknown,
): Partial<Record<AgentProvider, string>> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Partial<Record<AgentProvider, string>> = {};
  for (const harness of ["claude", "codex"] as const) {
    const url = nonemptyString(value[harness]);
    if (url !== undefined) result[harness] = url;
  }
  return result;
}

/** A `noAuth` value: absent is valid (no override); anything but a boolean is not. */
function optionalBoolean(value: unknown): { ok: true; value: boolean | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value === "boolean") return { ok: true, value };
  return { ok: false };
}

function modelDiscoveryConfig(value: unknown): ModelDiscoveryConfig | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind !== "openai-compatible") return undefined;
  if (value.url === undefined) return { kind: "openai-compatible" };
  const url = nonemptyString(value.url);
  if (url === undefined || !isHttpUrl(url)) return undefined;
  return { kind: "openai-compatible", url };
}

function applyPresetOverride(
  preset: ProviderProfile,
  value: ProfileRecord,
): ProviderProfile | undefined {
  const catalog =
    value.catalog === undefined ? [] : catalogEntries(value.catalog);
  if (catalog === undefined) return undefined;
  let profile = withCatalogOverrides(preset, catalog);
  const hs =
    value.harnesses === undefined ? undefined : harnesses(value.harnesses);
  if (value.harnesses !== undefined && hs === undefined) return undefined;
  const urls =
    value.harnessBaseUrl === undefined
      ? undefined
      : harnessUrls(value.harnessBaseUrl);
  if (value.harnessBaseUrl !== undefined && urls === undefined)
    return undefined;
  const credentialVar = value.anthropicCredentialVar;
  if (
    credentialVar !== undefined &&
    credentialVar !== "ANTHROPIC_API_KEY" &&
    credentialVar !== "ANTHROPIC_AUTH_TOKEN"
  ) {
    return undefined;
  }
  const environment = parsePlainEnvironmentMap(value.env, "profile env");
  if (!environment.ok) return undefined;
  const noAuth = optionalBoolean(value.noAuth);
  if (!noAuth.ok) return undefined;
  const discovery =
    value.modelDiscovery === undefined
      ? undefined
      : modelDiscoveryConfig(value.modelDiscovery);
  if (value.modelDiscovery !== undefined && discovery === undefined) return undefined;
  let slotModels: NonNullable<ProviderProfile["slotModels"]> | undefined;
  if (value.slotModels !== undefined) {
    if (preset.transport !== "copilot-proxy") return undefined;
    slotModels = slotModelOverrides(value.slotModels);
    if (slotModels === undefined) return undefined;
  }
  profile = {
    ...profile,
    ...(nonemptyString(value.displayName) !== undefined
      ? { displayName: nonemptyString(value.displayName)! }
      : {}),
    ...(nonemptyString(value.baseUrl) !== undefined
      ? { baseUrl: nonemptyString(value.baseUrl)! }
      : {}),
    ...(hs !== undefined ? { harnesses: hs } : {}),
    ...(nonemptyString(value.credentialEnvVar) !== undefined
      ? { credentialEnvVar: nonemptyString(value.credentialEnvVar)! }
      : {}),
    ...(noAuth.value !== undefined ? { noAuth: noAuth.value } : {}),
    ...(credentialVar !== undefined
      ? { anthropicCredentialVar: credentialVar }
      : {}),
    ...(urls !== undefined ? { harnessBaseUrl: urls } : {}),
    ...(Object.keys(environment.values).length > 0
      ? { env: { ...profile.env, ...environment.values } }
      : {}),
    ...(nonemptyString(value.primaryModel) !== undefined
      ? { primaryModel: nonemptyString(value.primaryModel)! }
      : {}),
    ...(nonemptyString(value.subagentModel) !== undefined
      ? { subagentModel: nonemptyString(value.subagentModel)! }
      : {}),
    ...(discovery !== undefined ? { modelDiscovery: discovery } : {}),
    ...(slotModels !== undefined && Object.keys(slotModels).length > 0
      ? { slotModels: { ...profile.slotModels, ...slotModels } }
      : {}),
  };
  return profile;
}

const SLOT_MODEL_KEYS = ["opus", "sonnet", "haiku", "smallFast"] as const;

/** Per-slot default model overrides; unknown keys or non-string values make the whole shape invalid. */
function slotModelOverrides(
  value: unknown,
): NonNullable<ProviderProfile["slotModels"]> | undefined {
  if (!isRecord(value)) return undefined;
  const result: NonNullable<ProviderProfile["slotModels"]> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!(SLOT_MODEL_KEYS as readonly string[]).includes(key)) return undefined;
    if (typeof raw !== "string") return undefined;
    const trimmed = nonemptyString(raw);
    if (trimmed === undefined) return undefined;
    result[key as (typeof SLOT_MODEL_KEYS)[number]] = trimmed;
  }
  return result;
}

function customProfile(
  id: string,
  value: ProfileRecord,
): ProviderProfile | undefined {
  const displayName = nonemptyString(value.displayName);
  const baseUrl = nonemptyString(value.baseUrl);
  const hs = harnesses(value.harnesses);
  const credentialEnvVar = nonemptyString(value.credentialEnvVar);
  const catalog = catalogEntries(value.catalog);
  const primaryModel = nonemptyString(value.primaryModel);
  const subagentModel = nonemptyString(value.subagentModel);
  const environment = parsePlainEnvironmentMap(value.env, "profile env");
  const noAuth = optionalBoolean(value.noAuth);
  if (
    displayName === undefined ||
    baseUrl === undefined ||
    hs === undefined ||
    catalog === undefined ||
    primaryModel === undefined ||
    subagentModel === undefined ||
    !environment.ok ||
    !noAuth.ok
  ) {
    return undefined;
  }
  const urls =
    value.harnessBaseUrl === undefined
      ? undefined
      : harnessUrls(value.harnessBaseUrl);
  if (value.harnessBaseUrl !== undefined && urls === undefined)
    return undefined;
  const anthropicCredentialVar = value.anthropicCredentialVar;
  if (
    anthropicCredentialVar !== undefined &&
    anthropicCredentialVar !== "ANTHROPIC_API_KEY" &&
    anthropicCredentialVar !== "ANTHROPIC_AUTH_TOKEN"
  ) {
    return undefined;
  }
  const discovery =
    value.modelDiscovery === undefined
      ? undefined
      : modelDiscoveryConfig(value.modelDiscovery);
  if (value.modelDiscovery !== undefined && discovery === undefined) return undefined;
  return {
    id,
    displayName,
    baseUrl,
    harnesses: hs,
    ...(credentialEnvVar !== undefined ? { credentialEnvVar } : {}),
    catalog,
    primaryModel,
    subagentModel,
    ...(noAuth.value !== undefined ? { noAuth: noAuth.value } : {}),
    ...(Object.keys(environment.values).length > 0 ? { env: environment.values } : {}),
    ...(urls !== undefined ? { harnessBaseUrl: urls } : {}),
    ...(anthropicCredentialVar !== undefined ? { anthropicCredentialVar } : {}),
    ...(discovery !== undefined ? { modelDiscovery: discovery } : {}),
  };
}

/**
 * The raw SecretStorage reference map for a profile. References deliberately
 * stay out of ProviderProfile and therefore out of every daemon RPC; launch
 * wiring resolves them immediately before it sends the cloned profile.
 */
export function profileEnvironmentSecretReferences(
  config: ConfigurationReader,
  profileId: string,
): unknown {
  const definitions = config.get<unknown>(PROFILE_DEFINITIONS_KEY);
  if (!isRecord(definitions)) return undefined;
  const profile = definitions[profileId];
  return isRecord(profile) ? profile.envSecrets : undefined;
}

interface ResolvedProfileDefinitions {
  profiles: ProviderProfile[];
  /**
   * Ids whose settings definition supplied `primaryModel` and survived
   * validation. A rejected override leaves the shipped preset standing, and
   * its primaryModel must not count as an explicit designation: the legacy
   * model setting should still map into the preset's catalog.
   */
  overridePrimaryModel: Set<string>;
}

/**
 * The shipped presets offered right now. The Copilot preset appears only when
 * the machine setting is on and the workspace is trusted.
 */
export function activePresets(config: ConfigurationReader): ProviderProfile[] {
  return PROVIDER_PRESETS.filter(
    (preset) => preset.transport === undefined || copilotPresetVisible(config),
  );
}

function resolveProfiles(
  config: ConfigurationReader,
  warnings: string[],
): ResolvedProfileDefinitions {
  const overridePrimaryModel = new Set<string>();
  const raw = config.get<unknown>(PROFILE_DEFINITIONS_KEY);
  const definitions = raw === undefined ? {} : raw;
  if (!isRecord(definitions)) {
    warnings.push(
      `sessionplane.${PROFILE_DEFINITIONS_KEY} must be an object; ignoring it.`,
    );
    return {
      profiles: activePresets(config),
      overridePrimaryModel: new Set(),
    };
  }

  const presets = new Map(
    PROVIDER_PRESETS.map((profile) => [profile.id, profile]),
  );
  const resolved: ProviderProfile[] = [];
  for (const preset of activePresets(config)) {
    const override = definitions[preset.id];
    if (override === undefined) {
      resolved.push(preset);
      continue;
    }
    const overrideRecord = isRecord(override) ? override : undefined;
    const profile =
      overrideRecord !== undefined
        ? applyPresetOverride(preset, overrideRecord)
        : undefined;
    const problems =
      profile === undefined
        ? ["its override has an invalid shape"]
        : validateProfile(profile);
    if (profile === undefined || problems.length > 0) {
      warnings.push(
        `Provider profile '${preset.id}' was ignored: ${problems.join(" ")}`,
      );
      resolved.push(preset);
    } else {
      resolved.push(profile);
      if (
        overrideRecord !== undefined &&
        nonemptyString(overrideRecord.primaryModel) !== undefined
      ) {
        overridePrimaryModel.add(preset.id);
      }
    }
  }
  for (const [id, value] of Object.entries(definitions)) {
    // A key that only trims to a preset id is treated as that preset's
    // definition, so a padded key cannot silently shadow the shipped profile
    // with a duplicate.
    const trimmedId = id.trim();
    if (presets.has(trimmedId)) {
      if (trimmedId !== id) {
        warnings.push(
          `Provider profile key '${id}' has surrounding whitespace and was ignored; use '${trimmedId}'.`,
        );
      }
      continue;
    }
    const profile = isRecord(value)
      ? customProfile(trimmedId, value)
      : undefined;
    const problems =
      profile === undefined
        ? ["its definition is incomplete or invalid"]
        : validateProfile(profile);
    if (profile === undefined || problems.length > 0) {
      warnings.push(
        `Provider profile '${id}' was ignored: ${problems.join(" ")}`,
      );
    } else {
      resolved.push(profile);
      overridePrimaryModel.add(trimmedId);
    }
  }
  return { profiles: resolved, overridePrimaryModel };
}

/**
 * The profiles themselves, with only definition-level warnings. Selection
 * warnings (a missing primary, an unused fallback) describe a harness choice
 * rather than a broken definition, so callers that enumerate every profile,
 * such as the credential commands, must not surface them.
 */
export function resolveProfileDefinitions(
  config: ConfigurationReader,
): { profiles: readonly ProviderProfile[]; warnings: readonly string[] } {
  const warnings: string[] = [];
  const { profiles } = resolveProfiles(config, warnings);
  return { profiles, warnings };
}

/**
 * True when neither the workspace nor the folder value of the profile
 * definitions setting holds any entry, so every profile comes from the user.
 * Fail-closed: any other value, including a non-object, counts as workspace
 * content. Profile ids are matched after trimming during resolution, so the
 * check does not look at individual keys. In an untrusted workspace a profile
 * may receive a stored credential only when this holds.
 */
export function workspaceDefinesNoProfiles(config: ConfigurationReader): boolean {
  const inspected = config.inspect<unknown>(PROFILE_DEFINITIONS_KEY);
  return [inspected?.workspaceValue, inspected?.workspaceFolderValue].every(
    (value) => value === undefined || value === null || (isRecord(value) && Object.keys(value).length === 0),
  );
}

/** Resolve profile selection, model designations, and legacy model compatibility. */
export function resolveProfilePreferences(
  config: ConfigurationReader,
  harness: AgentProvider,
): ResolvedProfilePreferences {
  const warnings: string[] = [];
  const { profiles, overridePrimaryModel } = resolveProfiles(config, warnings);
  const disabledProfileIds = getDisabledProfileIds(config);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const requestedPrimary = nonemptyString(
    config.get<unknown>(PRIMARY_PROFILE_KEYS[harness]),
  );
  let primaryProfile =
    requestedPrimary === undefined ? undefined : byId.get(requestedPrimary);
  if (requestedPrimary !== undefined && primaryProfile === undefined) {
    warnings.push(
      `Primary ${harness} profile '${requestedPrimary}' does not exist; using local CLI authentication.`,
    );
  }
  if (
    primaryProfile !== undefined &&
    !primaryProfile.harnesses.includes(harness)
  ) {
    warnings.push(
      `Provider profile '${primaryProfile.id}' does not serve ${harness}; using local CLI authentication.`,
    );
    primaryProfile = undefined;
  }

  if (requestedPrimary !== undefined && disabledProfileIds.includes(requestedPrimary)) {
    warnings.push(disabledProfileSelectionError(requestedPrimary));
  }

  const fallbackProfiles: ProviderProfile[] = [];
  const requestedFallbacks = stringArray(
    config.get<unknown>(FALLBACK_PROFILE_KEYS[harness]),
  );
  if (
    config.get<unknown>(FALLBACK_PROFILE_KEYS[harness]) !== undefined &&
    requestedFallbacks === undefined
  ) {
    warnings.push(
      `sessionplane.${FALLBACK_PROFILE_KEYS[harness]} must be an array of profile ids; ignoring it.`,
    );
  }
  const seen = new Set(primaryProfile === undefined ? [] : [primaryProfile.id]);
  for (const id of requestedFallbacks ?? []) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (disabledProfileIds.includes(id)) {
      warnings.push(`Fallback ${harness} profile '${id}' is disabled on this machine. Re-enable it or remove its fallback reference in SessionPlane Settings.`);
    }
    const profile = byId.get(id);
    if (profile === undefined) {
      warnings.push(
        `Fallback ${harness} profile '${id}' does not exist; skipping it.`,
      );
    } else if (!profile.harnesses.includes(harness)) {
      warnings.push(
        `Provider profile '${id}' does not serve ${harness}; skipping it.`,
      );
    } else {
      fallbackProfiles.push(profile);
    }
  }

  const legacyModel = resolveDefaultModel(config, harness);
  let model: string | undefined;
  if (primaryProfile === undefined) {
    model = legacyModel;
  } else {
    const explicitPrimary = overridePrimaryModel.has(primaryProfile.id);
    if (explicitPrimary || legacyModel === undefined) {
      model = primaryProfile.primaryModel;
    } else {
      const compatible = primaryProfile.catalog.some(
        (entry) => entry.id === legacyModel,
      )
        ? legacyModel
        : modelIdFor(primaryProfile, legacyModel);
      if (compatible !== undefined) {
        model = compatible;
      } else {
        model = primaryProfile.primaryModel;
        warnings.push(
          `sessionplane.${DEFAULT_MODEL_KEYS[harness]} '${legacyModel}' is not in profile '${primaryProfile.id}'; using '${model}'.`,
        );
      }
    }
  }

  return {
    profiles,
    disabledProfileIds,
    fallbackProfiles,
    warnings,
    ...(primaryProfile !== undefined ? { primaryProfile } : {}),
    ...(model !== undefined ? { model } : {}),
  };
}

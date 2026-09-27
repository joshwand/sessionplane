import { describe, expect, it } from "vitest";

import { OPENROUTER_PRESET, ZAI_PRESET } from "@vsagent/protocol";

import { buildComposerProfileOptions } from "../src/composer-profiles.js";
import type { ConfigurationReader } from "../src/preferences.js";
import type { ProfileSecretStore } from "../src/profile-secrets.js";

function config(values: Record<string, unknown> = {}): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

function secretsWith(stored: Record<string, string>): ProfileSecretStore {
  return {
    get: async (key: string) => stored[key],
    store: async () => undefined,
    delete: async () => undefined,
  };
}

describe("buildComposerProfileOptions", () => {
  it("lists only the profiles serving the session's agent, with an unprofiled row first", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key" }), ambient: {} },
    );

    // ANTHROPIC_PRESET serves only claude, so it must not appear for codex.
    expect(result.profiles.map((p) => p.id)).toEqual([null, "openrouter", "zai"]);
    expect(result.profiles[0]).toEqual({ id: null, label: "CLI's own auth" });
    expect(result.currentProfileId).toBe("zai");
  });

  it("reports the unprofiled current id as null", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({}), ambient: {} },
    );

    expect(result.currentProfileId).toBeNull();
  });

  it("puts the configured primary profile first, ahead of picker order", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex" },
      {
        config: config({ "codex.primaryProfile": "zai" }),
        secrets: secretsWith({ zai: "key", openrouter: "key" }),
        ambient: {},
      },
    );

    expect(result.profiles.map((p) => p.id)).toEqual([null, "zai", "openrouter"]);
  });

  it("shows the live model directly when the target catalog already serves that id", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key", openrouter: "key" }), ambient: {} },
    );

    const zaiOption = result.profiles.find((p) => p.id === "zai");
    expect(zaiOption?.detail).toBe(ZAI_PRESET.catalog.find((e) => e.id === "glm-4.6")?.displayName);
  });

  it("translates the live model by canonical name when the target catalog uses a different id", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "codex", activeProfileId: "zai", model: "glm-4.6" },
      { config: config(), secrets: secretsWith({ zai: "key", openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    const translated = OPENROUTER_PRESET.catalog.find((e) => e.id === "z-ai/glm-4.6");
    expect(openrouterOption?.detail).toBe(translated?.displayName);
  });

  it("falls back to the target's primary model when the live model has no equivalent", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({ openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    const primaryEntry = OPENROUTER_PRESET.catalog.find((e) => e.id === OPENROUTER_PRESET.primaryModel);
    expect(openrouterOption?.detail).toBe(primaryEntry?.displayName);
  });

  it("marks a profile with no resolvable credential as unavailable, without prompting", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({}), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeDefined();
  });

  it("leaves unavailableReason unset when the credential is a stored secret", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      { config: config(), secrets: secretsWith({ openrouter: "key" }), ambient: {} },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeUndefined();
  });

  it("leaves unavailableReason unset when the credential comes from the ambient environment", async () => {
    const result = await buildComposerProfileOptions(
      { provider: "claude" },
      {
        config: config(),
        secrets: secretsWith({}),
        ambient: { [OPENROUTER_PRESET.credentialEnvVar]: "ambient-key" },
      },
    );

    const openrouterOption = result.profiles.find((p) => p.id === "openrouter");
    expect(openrouterOption?.unavailableReason).toBeUndefined();
  });
});

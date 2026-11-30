import { describe, expect, it } from "vitest";

import { OPENROUTER_PRESET } from "@sessionplane/protocol";

import {
  clearProfileSecret,
  profileCredentialStatus,
  resolveProfileCredential,
  setProfileSecret,
  type ProfileSecretStore,
} from "../src/profile-secrets.js";

function fakeSecrets(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const store: ProfileSecretStore = {
    get: (key) => Promise.resolve(values.get(key)),
    store: (key, value) => {
      values.set(key, value);
      return Promise.resolve();
    },
    delete: (key) => {
      values.delete(key);
      return Promise.resolve();
    },
  };
  return { store, values };
}

describe("provider profile secrets", () => {
  it("prefers a stored profile-id secret over the ambient variable", async () => {
    const { store } = fakeSecrets({ openrouter: "stored-key" });

    await expect(
      resolveProfileCredential(store, OPENROUTER_PRESET, {
        OPENROUTER_API_KEY: "environment-key",
      }),
    ).resolves.toEqual({ secret: "stored-key", source: "secret" });
  });

  it("reports an ambient fallback without returning its value", async () => {
    const { store } = fakeSecrets();

    await expect(
      resolveProfileCredential(store, OPENROUTER_PRESET, {
        OPENROUTER_API_KEY: "environment-key",
      }),
    ).resolves.toEqual({ source: "environment" });
  });

  it("treats empty stored and ambient values as missing", async () => {
    const { store } = fakeSecrets({ openrouter: "" });

    await expect(
      resolveProfileCredential(store, OPENROUTER_PRESET, {
        OPENROUTER_API_KEY: "",
      }),
    ).resolves.toEqual({ source: "missing" });
  });

  it("produces source-only status descriptions with no credential value", async () => {
    const { store } = fakeSecrets({ openrouter: "do-not-display" });
    const stored = await profileCredentialStatus(store, OPENROUTER_PRESET, {
      OPENROUTER_API_KEY: "also-secret",
    });
    expect(stored).toEqual({
      source: "secret",
      description: "Stored securely in VS Code",
    });
    expect(JSON.stringify(stored)).not.toContain("do-not-display");
    expect(JSON.stringify(stored)).not.toContain("also-secret");

    const absent = fakeSecrets();
    await expect(
      profileCredentialStatus(absent.store, OPENROUTER_PRESET, {
        OPENROUTER_API_KEY: "also-secret",
      }),
    ).resolves.toEqual({
      source: "environment",
      description: "Environment variable OPENROUTER_API_KEY",
    });
    await expect(
      profileCredentialStatus(absent.store, OPENROUTER_PRESET, {}),
    ).resolves.toEqual({
      source: "missing",
      description: "Missing (store a key or set OPENROUTER_API_KEY)",
    });
  });

  it("uses the harness default variable when credentialEnvVar is blank or absent", async () => {
    const { store } = fakeSecrets({});
    const { credentialEnvVar: _omitted, ...base } = OPENROUTER_PRESET;
    const claude = { ...base, harnesses: ["claude"] as const };
    const codex = { ...base, harnesses: ["codex"] as const, credentialEnvVar: "  " };
    await expect(profileCredentialStatus(store, claude, {})).resolves.toEqual({
      source: "missing",
      description: "Missing (store a key or set ANTHROPIC_AUTH_TOKEN)",
    });
    await expect(
      profileCredentialStatus(store, { ...claude, anthropicCredentialVar: "ANTHROPIC_API_KEY" }, { ANTHROPIC_API_KEY: "x" }),
    ).resolves.toEqual({ source: "environment", description: "Environment variable ANTHROPIC_API_KEY" });
    await expect(profileCredentialStatus(store, codex, { OPENAI_API_KEY: "x" })).resolves.toEqual({
      source: "environment",
      description: "Environment variable OPENAI_API_KEY",
    });
  });

  it("reports 'none' rather than 'missing' for a noAuth profile, ignoring any stored secret", async () => {
    const { store } = fakeSecrets({ "local-proxy": "should-be-ignored" });
    const noAuthProfile = { ...OPENROUTER_PRESET, id: "local-proxy", noAuth: true, credentialEnvVar: "" };

    await expect(resolveProfileCredential(store, noAuthProfile, {})).resolves.toEqual({ source: "none" });
    await expect(profileCredentialStatus(store, noAuthProfile, {})).resolves.toEqual({
      source: "none",
      description: "No authentication required",
    });
  });

  it("stores a trimmed value under the profile id and can clear it", async () => {
    const { store, values } = fakeSecrets();

    await setProfileSecret(store, OPENROUTER_PRESET, "  new-key  ");
    expect([...values.entries()]).toEqual([["openrouter", "new-key"]]);

    await clearProfileSecret(store, OPENROUTER_PRESET);
    expect(values.size).toBe(0);
  });

  it("refuses to store a blank key", async () => {
    const { store, values } = fakeSecrets();

    await expect(
      setProfileSecret(store, OPENROUTER_PRESET, "   "),
    ).rejects.toThrow("API key cannot be empty");
    expect(values.size).toBe(0);
  });
});

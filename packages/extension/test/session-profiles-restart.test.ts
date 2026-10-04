// TASK-31.5 AC6: the session records the picked profile so a restart
// re-resolves the same one. `SessionProfiles` persists only the profile id
// into globalState (session-profiles.ts); the extension host resolves that
// id back to a full profile definition against current settings whenever a
// panel reattaches (see chat-panel.ts's `SessionProfileAccess.resolve`,
// wired up in extension.ts around `sessionProfiles.get` +
// `resolveProfileDefinitions`). This drives that same pair of exported
// primitives - SessionProfiles and resolveProfileDefinitions - end to end
// across a simulated restart, rather than trusting a hand-trace of the
// wiring between them.

import { describe, expect, it } from "vitest";

import type { ConfigurationReader } from "../src/preferences.js";
import { resolveProfileDefinitions } from "../src/profile-preferences.js";
import { SessionProfiles, type SessionProfileState } from "../src/session-profiles.js";

function config(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string): T | undefined {
      return values[key] as T | undefined;
    },
    inspect: () => undefined,
  };
}

/**
 * A globalState-backed store that actually persists, standing in for
 * `vscode.ExtensionContext.globalState` across the "restart" a fresh
 * `SessionProfiles` instance over the same object simulates.
 */
function backingStore(): SessionProfileState {
  let value: unknown = {};
  return {
    get<T>(_key: string, defaultValue: T): T {
      return (value ?? defaultValue) as T;
    },
    update(_key: string, next: unknown): Promise<void> {
      value = next;
      return Promise.resolve();
    },
  };
}

describe("session profile survives a restart", () => {
  it("re-resolves the picked profile to the same definition after a simulated restart", async () => {
    const store = backingStore();
    const before = new SessionProfiles(store);
    await before.set("session-1", "openrouter");

    // Simulate a cold restart: a fresh SessionProfiles built over the same
    // backing store, exactly as extension.ts does from context.globalState
    // on activation.
    const after = new SessionProfiles(store);
    const profileId = after.get("session-1");
    expect(profileId).toBe("openrouter");

    const cfg = config({});
    const { profiles } = resolveProfileDefinitions(cfg);
    const resolved = profiles.find((profile) => profile.id === profileId);

    expect(resolved).toBeDefined();
    expect(resolved?.id).toBe("openrouter");

    // Resolving twice from independent instances over the same store lands
    // on the identical profile definition, not merely the same id string.
    const again = new SessionProfiles(store);
    const secondLookup = profiles.find((profile) => profile.id === again.get("session-1"));
    expect(secondLookup).toBe(resolved);
  });

  it("the recorded id no longer existing in settings resolves to no profile, matching the resume-time guard", async () => {
    const store = backingStore();
    const before = new SessionProfiles(store);
    await before.set("session-2", "retired-profile");

    const after = new SessionProfiles(store);
    const profileId = after.get("session-2");
    expect(profileId).toBe("retired-profile");

    // "retired-profile" was never a shipped preset and settings define no
    // such id: current settings simply do not carry it. This is the
    // condition extension.ts's resume-time resolve() treats as unrecoverable
    // and reports as an error rather than silently falling back.
    const { profiles } = resolveProfileDefinitions(config({}));
    const resolved = profiles.find((profile) => profile.id === profileId);

    expect(resolved).toBeUndefined();
  });
});


it("resumes the recorded definition even when that provider is now disabled", async () => {
  const store = backingStore();
  await new SessionProfiles(store).set("disabled-session", "openrouter");
  const restoredId = new SessionProfiles(store).get("disabled-session");
  const { profiles } = resolveProfileDefinitions(config({ disabledProviderProfiles: ["openrouter"] }));
  const resumed = profiles.find(profile => profile.id === restoredId);
  expect(resumed?.id).toBe("openrouter");
  expect(resumed).toEqual(resolveProfileDefinitions(config({})).profiles.find(profile => profile.id === "openrouter"));
});

import { describe, expect, it } from "vitest";

import {
  SESSION_PROFILES_KEY,
  SessionProfiles,
  type SessionProfileState,
} from "../src/session-profiles.js";

function state(
  seed: unknown = {},
): SessionProfileState & { stored: unknown; updates: unknown[] } {
  return {
    stored: seed,
    updates: [],
    get<T>(_key: string, defaultValue: T): T {
      return (this.stored ?? defaultValue) as T;
    },
    update(key: string, value: unknown): Promise<void> {
      expect(key).toBe(SESSION_PROFILES_KEY);
      this.stored = value;
      this.updates.push(value);
      return Promise.resolve();
    },
  };
}

describe("SessionProfiles", () => {
  it("reads an existing session-to-profile association", () => {
    const profiles = new SessionProfiles(state({ session1: "openrouter" }));

    expect(profiles.get("session1")).toBe("openrouter");
    expect(profiles.get("unknown")).toBeUndefined();
  });

  it("sets and persists an association", async () => {
    const store = state();
    const profiles = new SessionProfiles(store);

    await profiles.set("session1", "openrouter");

    expect(profiles.get("session1")).toBe("openrouter");
    expect(store.stored).toEqual({ session1: "openrouter" });
  });

  it("deletes an association and does not write for an unknown session", async () => {
    const store = state({ session1: "openrouter", session2: "anthropic" });
    const profiles = new SessionProfiles(store);

    await profiles.delete("session1");
    await profiles.delete("unknown");

    expect(profiles.get("session1")).toBeUndefined();
    expect(store.stored).toEqual({ session2: "anthropic" });
    expect(store.updates).toHaveLength(1);
  });

  it("copies the source association to a fork", async () => {
    const store = state({ source: "openrouter" });
    const profiles = new SessionProfiles(store);

    await expect(profiles.copy("source", "fork")).resolves.toBe(true);

    expect(profiles.get("fork")).toBe("openrouter");
    expect(store.stored).toEqual({ source: "openrouter", fork: "openrouter" });
  });

  it("does not create or persist a fork association when the source is unknown", async () => {
    const store = state();
    const profiles = new SessionProfiles(store);

    await expect(profiles.copy("unknown", "fork")).resolves.toBe(false);

    expect(profiles.get("fork")).toBeUndefined();
    expect(store.updates).toEqual([]);
  });

  it("ignores malformed persisted entries", () => {
    const profiles = new SessionProfiles(
      state({
        good: "openrouter",
        empty: "",
        numeric: 42,
        nested: { id: "zai" },
      }),
    );

    expect(profiles.get("good")).toBe("openrouter");
    expect(profiles.get("empty")).toBeUndefined();
    expect(profiles.get("numeric")).toBeUndefined();
    expect(profiles.get("nested")).toBeUndefined();
  });

  it("persists independent snapshots across overlapping updates", async () => {
    const snapshots: unknown[] = [];
    const store: SessionProfileState = {
      get: <T>(_key: string, defaultValue: T): T => defaultValue,
      update: (_key, value) => {
        snapshots.push(value);
        return Promise.resolve();
      },
    };
    const profiles = new SessionProfiles(store);

    await Promise.all([
      profiles.set("session1", "openrouter"),
      profiles.set("session2", "anthropic"),
    ]);

    expect(snapshots).toEqual([
      { session1: "openrouter" },
      { session1: "openrouter", session2: "anthropic" },
    ]);
  });
});

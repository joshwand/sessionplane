// Provider profiles are launch-time data, but the daemon deliberately does
// not persist their credentials. Remembering only the profile id in VS Code's
// global state lets the extension resolve the profile and its secret again
// when a cold session resumes, without putting either secret material or a
// stale copy of the profile itself into persistence.

/** globalState key: session id -> provider profile id. */
export const SESSION_PROFILES_KEY = "sessionplane.sessionProfiles";

/** The small slice of vscode.Memento used here, kept structural for tests. */
export interface SessionProfileState {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

export type SessionProfileMap = Record<string, string>;

/**
 * Persistent association between a session and the provider profile that
 * launched it. Mutations update the in-memory map before awaiting globalState,
 * so overlapping callers cannot overwrite one another from stale reads.
 */
export class SessionProfiles {
  private readonly profiles: SessionProfileMap;

  constructor(private readonly state: SessionProfileState) {
    this.profiles = validMappings(state.get<unknown>(SESSION_PROFILES_KEY, {}));
  }

  get(sessionId: string): string | undefined {
    return this.profiles[sessionId];
  }

  async set(sessionId: string, profileId: string): Promise<void> {
    this.profiles[sessionId] = profileId;
    await this.persist();
  }

  async delete(sessionId: string): Promise<void> {
    if (!(sessionId in this.profiles)) return;
    delete this.profiles[sessionId];
    await this.persist();
  }

  /** Copy a source session's profile to its fork. False means none was known. */
  async copy(
    sourceSessionId: string,
    targetSessionId: string,
  ): Promise<boolean> {
    const profileId = this.get(sourceSessionId);
    if (profileId === undefined) return false;
    await this.set(targetSessionId, profileId);
    return true;
  }

  private async persist(): Promise<void> {
    // Store a snapshot: a Memento implementation may retain the value object,
    // and later in-place mutations must not alter persisted state before the
    // corresponding update completes.
    await this.state.update(SESSION_PROFILES_KEY, { ...this.profiles });
  }
}

/** Ignore malformed state left by an older build or manual state editing. */
function validMappings(value: unknown): SessionProfileMap {
  const mappings: SessionProfileMap = {};
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return mappings;
  for (const [sessionId, profileId] of Object.entries(value)) {
    if (sessionId !== "" && typeof profileId === "string" && profileId !== "") {
      mappings[sessionId] = profileId;
    }
  }
  return mappings;
}

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readAuthRequired } from '../src/auth-status.js';

let claudeDir: string;

const flagPath = (): string => join(claudeDir, 'daemon-auth-status.json');
const rosterPath = (): string => join(claudeDir, 'daemon', 'roster.json');

beforeEach(() => {
  claudeDir = mkdtempSync(join(tmpdir(), 'sessionplane-auth-'));
  mkdirSync(join(claudeDir, 'daemon'), { recursive: true });
});

afterEach(() => {
  rmSync(claudeDir, { recursive: true, force: true });
});

describe('readAuthRequired', () => {
  it('is false with no flag file', async () => {
    expect(await readAuthRequired(claudeDir)).toBe(false);
  });

  it('is true for a fresh auth_required flag', async () => {
    writeFileSync(flagPath(), JSON.stringify({ status: 'auth_required', since: 1 }));
    expect(await readAuthRequired(claudeDir)).toBe(true);
  });

  it('is false when the flag does not say auth_required', async () => {
    writeFileSync(flagPath(), JSON.stringify({ status: 'ok' }));
    expect(await readAuthRequired(claudeDir)).toBe(false);
  });

  it('is false when the CC daemon roster was updated after the flag (stale flag)', async () => {
    writeFileSync(flagPath(), JSON.stringify({ status: 'auth_required' }));
    const past = new Date(Date.now() - 60_000);
    utimesSync(flagPath(), past, past);
    writeFileSync(rosterPath(), '{}');
    expect(await readAuthRequired(claudeDir)).toBe(false);
  });

  it('remains true when the roster predates the flag', async () => {
    writeFileSync(rosterPath(), '{}');
    const past = new Date(Date.now() - 60_000);
    utimesSync(rosterPath(), past, past);
    writeFileSync(flagPath(), JSON.stringify({ status: 'auth_required' }));
    expect(await readAuthRequired(claudeDir)).toBe(true);
  });

  it('is false when the flag is older than a day even without a roster', async () => {
    writeFileSync(flagPath(), JSON.stringify({ status: 'auth_required' }));
    const past = new Date(Date.now() - 25 * 60 * 60 * 1000);
    utimesSync(flagPath(), past, past);
    expect(await readAuthRequired(claudeDir)).toBe(false);
  });
});

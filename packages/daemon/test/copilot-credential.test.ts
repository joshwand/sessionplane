import { describe, expect, it } from 'vitest';

import {
  FreshTokenTimeoutError,
  GhTokenError,
  GitHubCredentialHolder,
  readGhToken,
  type ExecFileFn,
} from '../src/copilot-credential.js';

describe('GitHubCredentialHolder', () => {
  it('sets, clears and notifies on change only', () => {
    const h = new GitHubCredentialHolder();
    const seen: Array<string | undefined> = [];
    const off = h.onChange((t) => seen.push(t));
    h.set('a', 'octo');
    h.set('a');
    h.set('b');
    h.clear();
    h.clear();
    off();
    h.set('c');
    expect(seen).toEqual(['a', 'b', undefined]);
    expect(h.get()).toBe('c');
  });

  it('requestFresh calls the requester and resolves with the next set token', async () => {
    const h = new GitHubCredentialHolder();
    h.set('old');
    h.setFreshTokenRequester(() => setTimeout(() => h.set('new'), 5));
    await expect(h.requestFresh(1000)).resolves.toBe('new');
  });

  it('coalesces concurrent requestFresh calls into one requester call', async () => {
    const h = new GitHubCredentialHolder();
    let calls = 0;
    h.setFreshTokenRequester(() => { calls += 1; setTimeout(() => h.set('new'), 5); });
    const results = await Promise.all([h.requestFresh(1000), h.requestFresh(1000), h.requestFresh(1000)]);
    expect(results).toEqual(['new', 'new', 'new']);
    expect(calls).toBe(1);
  });

  it('requestFresh rejects on timeout', async () => {
    const h = new GitHubCredentialHolder();
    await expect(h.requestFresh(20)).rejects.toBeInstanceOf(FreshTokenTimeoutError);
  });
});

describe('readGhToken', () => {
  it('runs gh without a shell and trims stdout', async () => {
    let call: { file: string; args: readonly string[]; timeout: number } | undefined;
    const exec: ExecFileFn = async (file, args, o) => {
      call = { file, args, timeout: o.timeout };
      return { stdout: 'tok123\n' };
    };
    await expect(readGhToken(exec)).resolves.toBe('tok123');
    expect(call).toEqual({ file: 'gh', args: ['auth', 'token', '--hostname', 'github.com'], timeout: 5000 });
  });

  it('maps ENOENT to gh-missing', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
    };
    await expect(readGhToken(exec)).rejects.toMatchObject({ code: 'gh-missing' });
  });

  it('maps a non-zero exit or empty output to gh-not-logged-in', async () => {
    const failing: ExecFileFn = async () => {
      throw Object.assign(new Error('exit 1'), { code: 1 });
    };
    await expect(readGhToken(failing)).rejects.toMatchObject({ code: 'gh-not-logged-in' });
    await expect(readGhToken(async () => ({ stdout: '  \n' }))).rejects.toBeInstanceOf(GhTokenError);
  });

  it('never puts stderr or the token in the error message', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('Command failed: gh auth token'), { code: 1, stderr: 'ghp_SECRETSTDERR' });
    };
    const err = await readGhToken(exec).catch((e: Error) => e);
    expect((err as Error).message).not.toContain('SECRETSTDERR');
  });

  it('maps a killed process to gh-timeout', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('killed'), { killed: true });
    };
    await expect(readGhToken(exec)).rejects.toMatchObject({ code: 'gh-timeout' });
  });
});

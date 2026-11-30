import { mkdtempSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as fallbackStore from '../src/profile-fallback-store.js';
import { DaemonServer } from '../src/server.js';

it('drains ordered fallback persistence before close resolves', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sessionplane-fallback-close-'));
  const original = fallbackStore.saveProfileFallbackStore;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  let calls = 0;
  const save = vi.spyOn(fallbackStore, 'saveProfileFallbackStore').mockImplementation(async (path, entries) => {
    calls++;
    if (calls === 1) await gate;
    await original(path, entries);
  });
  const server = new DaemonServer({claudeDir:join(root,'.claude'),claudeStateFile:join(root,'.claude.json'),stateDir:join(root,'.sessionplane')},undefined,{codexCatalog:null});
  const internal = server as unknown as {profileFallbackStore: Map<string,fallbackStore.PersistedProfileState>;writeProfileFallbackStore():Promise<void>};
  try {
    internal.profileFallbackStore.set('session',{activeProfileId:'first',profileHistory:[]});
    void internal.writeProfileFallbackStore();
    internal.profileFallbackStore.set('session',{activeProfileId:'second',profileHistory:[]});
    void internal.writeProfileFallbackStore();
    let closed = false;
    const closing = server.close().then(() => {closed=true;});
    await new Promise(resolve => setImmediate(resolve));
    expect(closed).toBe(false);
    expect(calls).toBe(1);
    release();
    await closing;
    expect(calls).toBe(2);
    expect(JSON.parse(readFileSync(join(root,'.sessionplane','profile-fallback-history.json'),'utf8')).session.activeProfileId).toBe('second');
    rmSync(root,{recursive:true,force:true});
    await new Promise(resolve => setImmediate(resolve));
    expect(existsSync(root)).toBe(false);
  } finally {
    release();
    await server.close();
    save.mockRestore();
    rmSync(root,{recursive:true,force:true});
  }
});

import { describe, expect, it } from 'vitest';
import { registerNewSessionCommands } from '../src/extension.js';
import { pickAgentAndProfile, type PickAgentAndProfileResult } from '../src/agent-profile-picker.js';

describe('registered new-session commands', () => {
  it('routes ordinary, project and other-workspace commands through defaults; provider command permits explicit CLI', async () => {
    const callbacks = new Map<string, (...args: any[]) => unknown>();
    const launches: { path?: string; another: boolean; result?: PickAgentAndProfileResult }[] = [];
    const offeredCounts: number[] = [];
    const offeredOptions: { ignoreFocusOut?: boolean }[] = [];
    const disposables = registerNewSessionCommands(async (path, another = false, mode = 'default') => {
      const result = await pickAgentAndProfile({
        config: { get: <T>(key: string) => (key === 'claude.primaryProfile' ? 'zai' : undefined) as T | undefined, inspect: () => undefined },
        secrets: { get: async () => 'stored-key', store: async () => {}, delete: async () => {} },
        showQuickPick: async (items, options) => { offeredCounts.push(items.length); offeredOptions.push(options); return items.find(item => item.provider === 'claude' && item.profile === undefined); },
        showInputBox: async () => { throw new Error('stored key must avoid prompting'); },
        showWarningMessage: () => {},
      }, mode);
      launches.push({ path, another, result });
    }, (name, callback) => { callbacks.set(name, callback); return { dispose() {} }; });

    expect(disposables).toHaveLength(4);
    await callbacks.get('sessionplane.newSession')!();
    await callbacks.get('sessionplane.newSessionInAnotherWorkspace')!();
    await callbacks.get('sessionplane.newSessionInProject')!({ projectPath: '/repo' });
    await callbacks.get('sessionplane.newSessionWithProvider')!();
    expect(launches.slice(0, 3).map(launch => launch.result?.profile?.id)).toEqual(['zai', 'zai', 'zai']);
    expect(launches[1]!.another).toBe(true);
    expect(launches[2]!.path).toBe('/repo');
    expect(launches[3]!.result).toEqual({ provider: 'claude' });
    expect(offeredCounts.slice(0, 3)).toEqual([2, 2, 2]);
    expect(offeredCounts[3]).toBeGreaterThan(2);
    expect(offeredOptions).toHaveLength(4);
    expect(offeredOptions.map(options => options.ignoreFocusOut)).toEqual([true, true, true, true]);
  });
});

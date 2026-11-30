import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FOLDER_IMPORT_LIST,
  GLOBAL_IMPORT_FLAG,
  IMPORT_NOTICE,
  LEGACY_SETTING_SCOPES,
  LEGACY_SETTING_SUFFIXES,
  WORKSPACE_IMPORT_FLAG,
  importLegacySettings,
  type LegacyConfiguration,
  type LegacyScope,
  type LegacySettingsEnvironment,
  type ScopedValues,
} from '../src/legacy-settings.js';

type Store = Map<string, unknown>;
const storeKey = (section: string, suffix: string, scope: LegacyScope, folderUri?: string): string =>
  `${section}.${suffix}@${scope}${folderUri === undefined ? '' : `:${folderUri}`}`;

function harness(options: { folders?: string[]; failUpdates?: (key: string) => boolean } = {}) {
  const settings: Store = new Map();
  const global = new Map<string, unknown>();
  const workspace = new Map<string, unknown>();
  const logs: string[] = [];
  const notices: string[] = [];
  const configuration: LegacyConfiguration = {
    inspect(section, suffix, folderUri): ScopedValues {
      return {
        global: settings.get(storeKey(section, suffix, 'user')),
        workspace: settings.get(storeKey(section, suffix, 'workspace')),
        folder: folderUri === undefined ? undefined : settings.get(storeKey(section, suffix, 'folder', folderUri)),
      };
    },
    async update(section, suffix, value, scope, folderUri) {
      const key = storeKey(section, suffix, scope, folderUri);
      if (options.failUpdates?.(key)) throw new Error('read-only');
      settings.set(key, value);
    },
  };
  const memento = (map: Map<string, unknown>) => ({
    get: <T>(key: string) => map.get(key) as T | undefined,
    update: async (key: string, value: unknown) => { map.set(key, value); },
  });
  const env: LegacySettingsEnvironment = {
    configuration,
    globalState: memento(global),
    workspaceState: memento(workspace),
    workspaceFolders: options.folders ?? [],
    log: (line) => logs.push(line),
    notify: (message) => notices.push(message),
  };
  return { env, settings, global, workspace, logs, notices };
}

describe('importLegacySettings', () => {
  it('lists the twelve carried-over keys', () => {
    expect(LEGACY_SETTING_SUFFIXES).toHaveLength(12);
  });

  it('keeps the scope table in step with package.json', () => {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      contributes: { configuration: { properties: Record<string, { scope?: string }> } | Array<{ properties: Record<string, { scope?: string }> }> };
    };
    const configuration = manifest.contributes.configuration;
    const properties = Array.isArray(configuration) ? Object.assign({}, ...configuration.map((c) => c.properties)) : configuration.properties;
    const byDeclared: Record<string, LegacyScope[]> = {
      machine: ['user'],
      'machine-overridable': ['user', 'workspace', 'folder'],
      window: ['user', 'workspace'],
      resource: ['user', 'workspace', 'folder'],
    };
    expect(Object.keys(LEGACY_SETTING_SCOPES).sort()).toEqual([...LEGACY_SETTING_SUFFIXES].sort());
    for (const suffix of LEGACY_SETTING_SUFFIXES) {
      const declared = (properties[`sessionplane.${suffix}`] as { scope?: string } | undefined)?.scope ?? 'window';
      expect(LEGACY_SETTING_SCOPES[suffix], suffix).toEqual(byDeclared[declared]);
    }
  });

  it('skips values whose declared scope cannot hold them without failing the pass', async () => {
    const h = harness({ folders: ['file:///a', 'file:///b'] });
    h.settings.set('vsagent.remoteImageHosts@workspace', ['w.example.com']);
    h.settings.set('vsagent.providerProfiles@folder:file:///b', [{ id: 'x' }]);
    const result = await importLegacySettings(h.env);
    expect(result.copied).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.skipped).toEqual([
      'remoteImageHosts [workspace] (scope does not allow workspace values)',
      'providerProfiles [folder file:///b] (scope does not allow folder values)',
    ]);
    expect(h.settings.has('sessionplane.remoteImageHosts@workspace')).toBe(false);
    expect(h.workspace.get(WORKSPACE_IMPORT_FLAG)).toBe(true);
    expect(h.notices).toEqual([]);
    expect(h.logs[0]).toContain('skipped');
  });

  it('copies user values verbatim, keeps the old entries and notifies once', async () => {
    const h = harness();
    const providers = [{ id: 'a', env: { X: '1' } }];
    h.settings.set('vsagent.providerProfiles@user', providers);
    h.settings.set('vsagent.envSecrets@user', ['TOKEN']);
    const result = await importLegacySettings(h.env);
    expect(h.settings.get('sessionplane.providerProfiles@user')).toBe(providers);
    expect(h.settings.get('sessionplane.envSecrets@user')).toEqual(['TOKEN']);
    expect(h.settings.get('vsagent.providerProfiles@user')).toBe(providers);
    expect(result.copied).toEqual(['envSecrets [user]', 'providerProfiles [user]']);
    expect(h.notices).toEqual([IMPORT_NOTICE]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toContain('providerProfiles [user]');
    expect(h.global.get(GLOBAL_IMPORT_FLAG)).toBe(true);
  });

  it('does not overwrite an existing new value, including a falsy one', async () => {
    const h = harness();
    h.settings.set('vsagent.defaultPermissionMode@user', 'plan');
    h.settings.set('sessionplane.defaultPermissionMode@user', '');
    const result = await importLegacySettings(h.env);
    expect(h.settings.get('sessionplane.defaultPermissionMode@user')).toBe('');
    expect(result.copied).toEqual([]);
    expect(h.notices).toEqual([]);
  });

  it('runs each scope once', async () => {
    const h = harness({ folders: ['file:///a'] });
    h.settings.set('vsagent.env@user', { A: '1' });
    await importLegacySettings(h.env);
    h.settings.delete('sessionplane.env@user');
    const second = await importLegacySettings(h.env);
    expect(second.copied).toEqual([]);
    expect(h.settings.has('sessionplane.env@user')).toBe(false);
    expect(h.workspace.get(WORKSPACE_IMPORT_FLAG)).toBe(true);
  });

  it('skips workspace and folder passes when no folder is open', async () => {
    const h = harness();
    h.settings.set('vsagent.env@workspace', { A: '1' });
    await importLegacySettings(h.env);
    expect(h.settings.has('sessionplane.env@workspace')).toBe(false);
    expect(h.workspace.has(WORKSPACE_IMPORT_FLAG)).toBe(false);
  });

  it('copies workspace values, and folder values only in multi-root workspaces', async () => {
    const single = harness({ folders: ['file:///a'] });
    single.settings.set('vsagent.env@workspace', { A: '1' });
    single.settings.set('vsagent.env@folder:file:///a', { B: '2' });
    await importLegacySettings(single.env);
    expect(single.settings.get('sessionplane.env@workspace')).toEqual({ A: '1' });
    expect(single.settings.has('sessionplane.env@folder:file:///a')).toBe(false);

    const multi = harness({ folders: ['file:///a', 'file:///b'] });
    multi.settings.set('vsagent.env@folder:file:///b', { B: '2' });
    const result = await importLegacySettings(multi.env);
    expect(multi.settings.get('sessionplane.env@folder:file:///b')).toEqual({ B: '2' });
    expect(result.copied).toEqual(['env [folder file:///b]']);
    expect(multi.workspace.get(FOLDER_IMPORT_LIST)).toEqual(['file:///a', 'file:///b']);
  });

  it('imports a folder added after the first pass', async () => {
    const h = harness({ folders: ['file:///a', 'file:///b'] });
    await importLegacySettings(h.env);
    const later = { ...h.env, workspaceFolders: ['file:///a', 'file:///b', 'file:///c'] };
    h.settings.set('vsagent.env@folder:file:///c', { C: '3' });
    h.settings.set('vsagent.env@folder:file:///a', { A: '1' });
    const result = await importLegacySettings(later);
    expect(result.copied).toEqual(['env [folder file:///c]']);
  });

  it('continues past a failed key, reports it and leaves that pass unrecorded for a retry', async () => {
    const h = harness({ folders: ['file:///a'], failUpdates: (key) => key === 'sessionplane.env@workspace' });
    h.settings.set('vsagent.env@workspace', { A: '1' });
    h.settings.set('vsagent.envSecrets@workspace', ['TOKEN']);
    h.settings.set('vsagent.env@user', { U: '1' });
    const result = await importLegacySettings(h.env);
    expect(result.copied).toEqual(['env [user]', 'envSecrets [workspace]']);
    expect(result.failed).toEqual(['env [workspace]: read-only']);
    expect(h.global.get(GLOBAL_IMPORT_FLAG)).toBe(true);
    expect(h.workspace.has(WORKSPACE_IMPORT_FLAG)).toBe(false);
    expect(h.logs[0]).toContain('failed env [workspace]: read-only');
    expect(h.notices).toEqual([IMPORT_NOTICE]);
    const retry = await importLegacySettings({ ...h.env, configuration: { ...h.env.configuration, update: async (...a) => { h.settings.set(storeKey(a[0], a[1], a[3], a[4]), a[2]); } } });
    expect(retry.copied).toEqual(['env [workspace]']);
    expect(h.workspace.get(WORKSPACE_IMPORT_FLAG)).toBe(true);
  });

  it('records a folder only when its own pass had no failure', async () => {
    const h = harness({ folders: ['file:///a', 'file:///b'], failUpdates: (key) => key === 'sessionplane.env@folder:file:///a' });
    h.settings.set('vsagent.env@folder:file:///a', { A: '1' });
    h.settings.set('vsagent.env@folder:file:///b', { B: '1' });
    await importLegacySettings(h.env);
    expect(h.workspace.get(FOLDER_IMPORT_LIST)).toEqual(['file:///b']);
  });

  it('never throws and logs when only failures occur', async () => {
    const h = harness({ failUpdates: () => true });
    h.settings.set('vsagent.env@user', { U: '1' });
    const result = await importLegacySettings(h.env);
    expect(result.copied).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(h.notices).toEqual([]);
    expect(h.logs).toHaveLength(1);
  });

  it('is silent when there is nothing to import', async () => {
    const h = harness();
    await importLegacySettings(h.env);
    expect(h.logs).toEqual([]);
    expect(h.notices).toEqual([]);
    expect(h.global.get(GLOBAL_IMPORT_FLAG)).toBe(true);
  });
});

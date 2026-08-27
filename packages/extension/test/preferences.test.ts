// Tests for the creation-time preference resolution: default model per
// provider and the permission-mode clamp described in src/preferences.ts.

import { describe, expect, it } from 'vitest';

import {
  FALLBACK_PERMISSION_MODE,
  PERMISSION_MODE_KEY,
  type ConfigurationReader,
  resolveDefaultModel,
  resolvePermissionMode,
  resolveSessionDefaults,
} from '../src/preferences.js';

/** Config stand-in. `inspect` layers are only used for the permission-mode key. */
function config(options: {
  model?: Record<string, unknown>;
  inspected?: {
    defaultValue?: unknown;
    globalValue?: unknown;
    workspaceValue?: unknown;
    workspaceFolderValue?: unknown;
  };
}): ConfigurationReader {
  const models = options.model ?? {};
  return {
    get<T>(section: string): T | undefined {
      return (models[section] as T) ?? undefined;
    },
    inspect<T>(section: string) {
      if (section !== PERMISSION_MODE_KEY) return undefined;
      return options.inspected as
        | {
            defaultValue?: T;
            globalValue?: T;
            workspaceValue?: T;
            workspaceFolderValue?: T;
          }
        | undefined;
    },
  };
}

describe('resolveDefaultModel', () => {
  it('resolves per provider, reading different keys for claude and codex', () => {
    const cfg = config({
      model: { 'claude.defaultModel': 'claude-opus', 'codex.defaultModel': 'codex-5' },
    });
    expect(resolveDefaultModel(cfg, 'claude')).toBe('claude-opus');
    expect(resolveDefaultModel(cfg, 'codex')).toBe('codex-5');
  });

  it('resolves an empty string to undefined', () => {
    const cfg = config({ model: { 'claude.defaultModel': '' } });
    expect(resolveDefaultModel(cfg, 'claude')).toBeUndefined();
  });

  it('resolves a whitespace-only string to undefined', () => {
    const cfg = config({ model: { 'claude.defaultModel': '   ' } });
    expect(resolveDefaultModel(cfg, 'claude')).toBeUndefined();
  });

  it('resolves a non-string value to undefined', () => {
    const cfg = config({ model: { 'claude.defaultModel': 42 } });
    expect(resolveDefaultModel(cfg, 'claude')).toBeUndefined();
  });
});

describe('resolvePermissionMode', () => {
  it('honors the user-level value as written, including an escalated one', () => {
    const cfg = config({ inspected: { globalValue: 'bypassPermissions' } });
    expect(resolvePermissionMode(cfg)).toEqual({ mode: 'bypassPermissions' });
  });

  it('applies a workspace value that de-escalates relative to the user value', () => {
    const cfg = config({
      inspected: { globalValue: 'acceptEdits', workspaceValue: 'plan' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({ mode: 'plan' });
  });

  it('clamps a workspace value that escalates relative to the user value', () => {
    const cfg = config({
      inspected: { globalValue: 'default', workspaceValue: 'bypassPermissions' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({
      mode: 'default',
      clamp: { requested: 'bypassPermissions', applied: 'default' },
    });
  });

  it('prefers workspaceFolderValue over workspaceValue', () => {
    const cfg = config({
      inspected: {
        globalValue: 'acceptEdits',
        workspaceValue: 'auto',
        workspaceFolderValue: 'plan',
      },
    });
    expect(resolvePermissionMode(cfg)).toEqual({ mode: 'plan' });
  });

  it('ignores an unrecognized workspace-level value and falls back to the user value', () => {
    const cfg = config({
      inspected: { globalValue: 'acceptEdits', workspaceValue: 'not-a-real-mode' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({ mode: 'acceptEdits' });
  });

  it('falls back when inspect returns undefined', () => {
    const cfg = config({});
    expect(resolvePermissionMode(cfg)).toEqual({ mode: FALLBACK_PERMISSION_MODE });
  });

  it('clamps a workspace escalation on a fresh install, where only defaultValue is set', () => {
    const cfg = config({
      inspected: { defaultValue: 'default', workspaceValue: 'bypassPermissions' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({
      mode: 'default',
      clamp: { requested: 'bypassPermissions', applied: 'default' },
    });
  });

  it('clamps a workspace-folder escalation on a fresh install, where only defaultValue is set', () => {
    const cfg = config({
      inspected: { defaultValue: 'default', workspaceFolderValue: 'acceptEdits' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({
      mode: 'default',
      clamp: { requested: 'acceptEdits', applied: 'default' },
    });
  });

  it('applies a workspace de-escalation on a fresh install, where only defaultValue is set', () => {
    const cfg = config({
      inspected: { defaultValue: 'default', workspaceValue: 'plan' },
    });
    expect(resolvePermissionMode(cfg)).toEqual({ mode: 'plan' });
  });
});

describe('resolveSessionDefaults', () => {
  it('on a fresh install with nothing configured, omits the model and permissionMode keys entirely', () => {
    // Regression test for AC#4 ("existing users retain safe defaults after
    // upgrade"): the params object createSession in extension.ts builds only
    // adds `model`/`permissionMode` when this returns them, so the daemon
    // must see the keys absent, not merely undefined, to keep deferring to
    // the provider exactly as it did before these settings existed.
    const cfg = config({ inspected: { defaultValue: 'default' } });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect('model' in defaults).toBe(false);
    expect('permissionMode' in defaults).toBe(false);
  });

  it('omits permissionMode when it resolves to the fallback', () => {
    const cfg = config({ inspected: { globalValue: 'default' } });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect(defaults.permissionMode).toBeUndefined();
  });

  it('omits model when unset', () => {
    const cfg = config({ inspected: { globalValue: 'default' } });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect(defaults.model).toBeUndefined();
  });

  it('includes model and reports the clamp, but still omits permissionMode when the clamp lands on the fallback', () => {
    const cfg = config({
      model: { 'claude.defaultModel': 'claude-opus' },
      inspected: { globalValue: 'default', workspaceValue: 'bypassPermissions' },
    });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect(defaults).toEqual({
      model: 'claude-opus',
      clamp: { requested: 'bypassPermissions', applied: 'default' },
    });
  });

  it('on a fresh install, omits permissionMode but still reports the clamp when a workspace value escalates', () => {
    const cfg = config({
      inspected: { defaultValue: 'default', workspaceValue: 'bypassPermissions' },
    });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect(defaults.permissionMode).toBeUndefined();
    expect(defaults.clamp).toEqual({ requested: 'bypassPermissions', applied: 'default' });
  });

  it('includes model and permissionMode together when both are set and non-default', () => {
    const cfg = config({
      model: { 'claude.defaultModel': 'claude-opus' },
      inspected: { globalValue: 'acceptEdits' },
    });
    const defaults = resolveSessionDefaults(cfg, 'claude');
    expect(defaults).toEqual({
      model: 'claude-opus',
      permissionMode: 'acceptEdits',
    });
  });
});

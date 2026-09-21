import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SettingsPanel, formatValue } from '../src/SettingsPanel.js';
import type { SettingsEntry, SettingsOverrides } from '../src/bridge.js';

afterEach(cleanup);

const CWD = '/Users/test/beta';

const entries: SettingsEntry[] = [
  { key: 'model', value: 'local-model', source: 'local', path: `${CWD}/.claude/settings.local.json` },
  {
    key: 'permissions.allow',
    value: ['Read(//tmp/**)'],
    source: 'user',
    path: '/Users/test/.claude/settings.json',
  },
  {
    key: 'permissions.allow',
    value: ['Bash(ls:*)'],
    source: 'project',
    path: `${CWD}/.claude/settings.json`,
  },
  { key: 'hooks', value: { PreToolUse: 1 }, source: 'project', path: `${CWD}/.claude/settings.json` },
  { key: 'env.MY_SECRET', value: '<redacted>', source: 'project' },
  { key: 'permissions.defaultMode', value: 'plan', source: 'managed' },
];

function renderPanel(
  overrides: {
    cwd?: string | undefined;
    entries?: SettingsEntry[];
    overrides?: SettingsOverrides;
    loading?: boolean;
    error?: string | undefined;
  } = {},
) {
  return render(
    <SettingsPanel
      cwd={'cwd' in overrides ? overrides.cwd : CWD}
      entries={overrides.entries ?? entries}
      overrides={overrides.overrides ?? {}}
      loading={overrides.loading ?? false}
      error={overrides.error}
    />,
  );
}

function rows(container: HTMLElement): { key: string; value: string; source: string }[] {
  return [...container.querySelectorAll('.settings-row')].map((row) => ({
    key: row.querySelector('.settings-key')?.textContent ?? '',
    value: row.querySelector('.settings-value')?.textContent ?? '',
    source: row.querySelector('.settings-source')?.textContent ?? '',
  }));
}

describe('SettingsPanel', () => {
  it('renders one row per entry with its source badge, repeats included', () => {
    const { container } = renderPanel();
    expect(rows(container)).toEqual([
      { key: 'model', value: 'local-model', source: 'local' },
      { key: 'permissions.allow', value: '["Read(//tmp/**)"]', source: 'user' },
      { key: 'permissions.allow', value: '["Bash(ls:*)"]', source: 'project' },
      { key: 'hooks', value: '{"PreToolUse":1}', source: 'project' },
      { key: 'env.MY_SECRET', value: '<redacted>', source: 'project' },
      { key: 'permissions.defaultMode', value: 'plan', source: 'managed' },
    ]);
  });

  it('badges carry a tier class and the settings file path as a tooltip', () => {
    const { container } = renderPanel();
    const badges = [...container.querySelectorAll('.settings-source')];
    expect(badges[0]?.className).toContain('settings-source-local');
    expect(badges[0]?.getAttribute('title')).toBe(`${CWD}/.claude/settings.local.json`);
    // No path on the entry means no tooltip rather than an empty one.
    expect(badges[4]?.getAttribute('title')).toBeNull();
  });

  it('shows the resolution directory and the staleness note', () => {
    const { container } = renderPanel();
    expect(container.querySelector('.settings-cwd')?.textContent).toBe(CWD);
    expect(container.querySelector('.settings-note')?.textContent).toContain(
      'may have loaded older values',
    );
  });

  it('omits the overrides group when there are none', () => {
    const { container } = renderPanel();
    const titles = [...container.querySelectorAll('.settings-group-title')].map(
      (t) => t.textContent,
    );
    expect(titles).toEqual(['Settings chain']);
  });

  it('lists runner overrides above the chain when present', () => {
    const { container } = renderPanel({
      overrides: { model: 'runner-model', permissionMode: 'acceptEdits' },
      entries: [],
    });
    const titles = [...container.querySelectorAll('.settings-group-title')].map(
      (t) => t.textContent,
    );
    expect(titles).toEqual(['Session settings', 'Settings chain']);
    expect(rows(container)).toEqual([
      { key: 'model', value: 'runner-model', source: 'session' },
      { key: 'permission mode', value: 'acceptEdits', source: 'session' },
    ]);
    expect(container.querySelector('.settings-empty')?.textContent).toBe(
      'No settings resolved for this directory.',
    );
  });

  it('uses the provider explanation when inspection does not apply', () => {
    const { container } = render(
      <SettingsPanel
        applicable={false}
        reason="Settings inspection applies to Claude sessions only."
        cwd={undefined}
        entries={[]}
        overrides={{}}
        loading={false}
      />,
    );
    expect(container.textContent).toBe('Settings inspection applies to Claude sessions only.');
  });

  it('shows a loading placeholder before the first snapshot arrives', () => {
    const { container } = renderPanel({ cwd: undefined, entries: [], loading: true });
    expect(container.querySelector('.settings-cwd')).toBeNull();
    expect(container.querySelector('.settings-empty')?.textContent).toBe('Reading settings…');
  });

  it('shows the error text instead of the loading placeholder when the fetch failed', () => {
    const { container } = renderPanel({
      cwd: undefined,
      entries: [],
      loading: true,
      error: 'Could not read session settings: daemon unreachable',
    });
    expect(container.querySelector('.settings-empty')).toBeNull();
    expect(container.querySelector('.settings-error')?.textContent).toBe(
      'Could not read session settings: daemon unreachable',
    );
  });

  it('formats scalars as text and structures as JSON', () => {
    expect(formatValue('plain')).toBe('plain');
    expect(formatValue(false)).toBe('false');
    expect(formatValue(['a', 'b'])).toBe('["a","b"]');
  });
});

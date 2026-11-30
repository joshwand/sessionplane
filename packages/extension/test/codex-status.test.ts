import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { codexStatusNotifier } from '../src/codex-status.js';
it('warns once per unavailable transition, including recurrence after recovery', () => {
  const notify = vi.fn(); const apply = codexStatusNotifier(notify);
  apply({ state: 'available' }); expect(notify).not.toHaveBeenCalled();
  apply({ state: 'not-installed' }); apply({ state: 'not-installed' });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0]?.[0]).toContain('history is unavailable');
  apply({ state: 'signed-out' }); expect(notify).toHaveBeenCalledTimes(2);
  apply({ state: 'available' }); apply({ state: 'signed-out' }); expect(notify).toHaveBeenCalledTimes(3);
});
it('shows version skew once', () => {
  const notify = vi.fn(); const apply = codexStatusNotifier(notify);
  apply({ state: 'available', versionWarning: 'Newer CLI; continuing.' });
  apply({ state: 'available', versionWarning: 'Newer CLI; continuing.' });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith('Newer CLI; continuing.');
});

it('retains the effective Selection menu gate in the parsed extension manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(manifest.contributes.menus.commandPalette.find((entry: { command: string }) => entry.command === 'sessionplane.attachSelection')).toMatchObject({ when: '!sessionplane.codexChat' });
  expect(manifest.contributes.commands.find((entry: { command: string }) => entry.command === 'sessionplane.attachSelection')).toMatchObject({ enablement: '!sessionplane.codexChat' });
});

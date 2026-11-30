import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EnvironmentEditor } from '../src/settings/EnvironmentEditor.js';
import type { SettingsEnvironmentRow } from '@sessionplane/session-view';

afterEach(cleanup);

const rows: SettingsEnvironmentRow[] = [
  { name: 'REGION', kind: 'plain', value: 'us-east-1', source: 'local' },
  { name: 'GITHUB_TOKEN', kind: 'secret', secretStatus: 'saved', source: 'local', shadowedPlain: true },
  { name: 'INHERITED', kind: 'plain', value: 'from-user', source: 'inherited', sourceScope: { kind: 'user' } },
];

function editor(overrides: Partial<React.ComponentProps<typeof EnvironmentEditor>> = {}) {
  const onSave = vi.fn();
  const onRemove = vi.fn();
  const onDirtyChange = vi.fn();
  const view = render(<EnvironmentEditor rows={rows} scope={{ kind: 'workspace' }} baseline="base-1" requestId={() => 'request-1'} onSave={onSave} onRemove={onRemove} onDirtyChange={onDirtyChange} {...overrides} />);
  return { ...view, onSave, onRemove, onDirtyChange };
}

describe('EnvironmentEditor', () => {
  it('separates local and inherited values and explains a shadowed plain value', () => {
    editor();
    expect(screen.getByText('REGION')).toBeTruthy();
    expect(screen.getByText('us-east-1')).toBeTruthy();
    expect(screen.getByText('Secret saved')).toBeTruthy();
    expect(screen.getByText('Inherited')).toBeTruthy();
    expect(screen.getByText('from-user')).toBeTruthy();
    expect(screen.getByText('Inherited from User.')).toBeTruthy();
    expect(screen.getByText(/takes precedence over a plain value/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Override here' })).toBeTruthy();
  });

  it('saves an allowed empty plain value with its scope and profile identity', () => {
    const { onSave } = editor({ profileId: 'openrouter' });
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0]!, { target: { value: 'EMPTY_ALLOWED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({
      type: 'saveEnvironment', requestId: 'request-1', scope: { kind: 'workspace' }, profileId: 'openrouter',
      name: 'EMPTY_ALLOWED', kind: 'plain', value: '', baseline: 'base-1',
    });
  });

  it('validates names, empty secrets, and NUL values before posting', () => {
    const { onSave } = editor();
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    let inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0]!, { target: { value: 'bad-name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('valid environment variable');
    fireEvent.change(inputs[0]!, { target: { value: 'TOKEN' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Secret' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('Enter a secret value');
    const secret = screen.getByLabelText('Value') as HTMLInputElement;
    fireEvent.change(secret, { target: { value: 'x\0y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('NUL');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('never loads a saved secret and clears one after save or cancel', () => {
    const { onSave } = editor();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    const secret = screen.getByLabelText('Value') as HTMLInputElement;
    expect(secret.type).toBe('password');
    expect(secret.value).toBe('');
    fireEvent.change(secret, { target: { value: '  retain whitespace  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ name: 'GITHUB_TOKEN', kind: 'secret', value: '  retain whitespace  ' });
    expect((screen.getByLabelText('Value') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'temporary' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect((screen.getByLabelText('Value') as HTMLInputElement).value).toBe('');
  });

  it('keeps a plain draft for a host failure and resets it only when baseline changes', () => {
    const { rerender, onDirtyChange } = editor({ error: 'Storage write failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'us-west-2' } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('alert').textContent).toBe('Storage write failed');
    rerender(<EnvironmentEditor rows={rows} scope={{ kind: 'workspace' }} baseline="base-2" requestId={() => 'request-2'} onSave={vi.fn()} onRemove={vi.fn()} onDirtyChange={onDirtyChange} />);
    expect(screen.queryByLabelText('Value')).toBeNull();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('does not let another row action replace a dirty draft', () => {
    editor();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'us-west-2' } });
    expect((screen.getByRole('button', { name: 'Replace' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByRole('button', { name: 'Remove' })[1] as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Override here' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Value') as HTMLInputElement).value).toBe('us-west-2');
  });

  it('removes a local value through the scoped mutation contract', () => {
    const { onRemove } = editor();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
    expect(onRemove).toHaveBeenCalledWith({ type: 'removeEnvironment', requestId: 'request-1', scope: { kind: 'workspace' }, name: 'REGION', baseline: 'base-1' });
  });
});

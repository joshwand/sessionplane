import { afterEach, describe, expect, it } from 'vitest';

import { ChatPanels } from '../src/chat-panel.js';
import { commands, window, workspace } from './vscode-stub.js';

type OpenFile = (path: string, line?: number) => Promise<void>;

function openFile(panels: ChatPanels): OpenFile {
  return (panels as unknown as { openFile: OpenFile }).openFile;
}

const originalExecuteCommand = commands.executeCommand;
const originalOpenTextDocument = workspace.openTextDocument;
const originalShowTextDocument = window.showTextDocument;

afterEach(() => {
  commands.executeCommand = originalExecuteCommand;
  commands.executed.length = 0;
  workspace.openTextDocument = originalOpenTextDocument;
  window.showTextDocument = originalShowTextDocument;
  window.warnings.length = 0;
});

describe('opening markdown file links', () => {
  it('uses VS Code’s resource editor for a link without a line', async () => {
    const panels = new ChatPanels({} as never, {} as never, () => undefined);
    workspace.openTextDocument = (async () => { throw new Error('should not open as text'); }) as never;

    await openFile(panels)('/workspace/output.png');

    expect(commands.executed).toContainEqual({
      command: 'vscode.open',
      args: [expect.objectContaining({ fsPath: '/workspace/output.png' }), { preview: true }],
    });
    expect(window.warnings).toEqual([]);
  });

  it('opens a text editor and selects the requested line when a line is present', async () => {
    const panels = new ChatPanels({} as never, {} as never, () => undefined);
    const openedPaths: string[] = [];
    const reveals: unknown[][] = [];
    const editor = {
      revealRange: (...args: unknown[]) => reveals.push(args),
      selection: undefined as unknown,
    };
    workspace.openTextDocument = async (path: string) => {
      openedPaths.push(path);
      return { path } as never;
    };
    window.showTextDocument = async () => editor as never;

    await openFile(panels)('/workspace/readme.md', 3);

    expect(openedPaths).toEqual(['/workspace/readme.md']);
    expect(commands.executed).toEqual([]);
    expect(reveals).toEqual([
      [expect.objectContaining({ start: { line: 2, character: 0 } }), 2],
    ]);
    expect(editor.selection).toMatchObject({ start: { line: 2, character: 0 } });
  });

  it('warns when VS Code cannot open a resource without rejecting the link request', async () => {
    const panels = new ChatPanels({} as never, {} as never, () => undefined);
    commands.executeCommand = async () => { throw new Error('resource editor unavailable'); };

    await expect(openFile(panels)('/workspace/output.png')).resolves.toBeUndefined();

    expect(window.warnings).toEqual(['Could not open /workspace/output.png: Error: resource editor unavailable']);
  });
});

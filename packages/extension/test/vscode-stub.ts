// Stands in for the `vscode` module under vitest, which runs outside the
// extension host. Only the members chat-panel.ts touches at import time are
// here; anything a test actually drives is passed in as a fake instead.

/**
 * Mutable stand-ins a test can point at its own fakes. The extension host
 * members are read through this object at call time, so a test can set
 * `window.activeTextEditor` or `workspace.workspaceFolders` before driving the
 * code under test and reset it afterwards.
 */
export const window = {
  createWebviewPanel: () => {
    throw new Error('createWebviewPanel is not available outside the extension host');
  },
  showInformationMessage: () => Promise.resolve(undefined),
  showWarningMessage: (message: string) => {
    window.warnings.push(message);
    return Promise.resolve(undefined);
  },
  showTextDocument: () => Promise.resolve(undefined),
  /** Messages showWarningMessage was called with, in order. */
  warnings: [] as string[],
  activeTextEditor: undefined as unknown,
  onDidChangeActiveTextEditor: (_listener: (editor: unknown) => void) => ({
    dispose: () => undefined,
  }),
  /**
   * Quick pick. The default dismisses, as a real one does when nothing is
   * chosen; a test that drives a pick replaces this with a fake that records
   * the items it was offered and returns one of them.
   */
  showQuickPick: (_items: unknown, _options?: unknown): Promise<unknown> =>
    Promise.resolve(undefined),
  /**
   * Input box. The default dismisses, as a real one does on Escape; a test
   * that drives a prompt replaces this with a fake that returns the typed
   * value (or `undefined` to simulate cancelling).
   */
  showInputBox: (_options?: unknown): Promise<string | undefined> => Promise.resolve(undefined),
};

/** vscode.QuickPickItemKind, whose Separator member the pickers mark rows with. */
export const QuickPickItemKind = { Separator: -1, Default: 0 } as const;

/**
 * Command execution, which the sidebar uses to reveal its own view. A test
 * drives it by reading `executed` or by replacing `executeCommand` with a fake
 * that stands in for what revealing the view does.
 */
export const commands = {
  /** Commands executeCommand was called with, in order. */
  executed: [] as { command: string; args: unknown[] }[],
  executeCommand: (command: string, ...args: unknown[]): Promise<unknown> => {
    commands.executed.push({ command, args });
    return Promise.resolve(undefined);
  },
};

export const workspace = {
  findFiles: (_include: unknown, _exclude?: unknown, _maxResults?: number) =>
    Promise.resolve([] as { fsPath: string }[]),
  openTextDocument: () => Promise.resolve(undefined),
  workspaceFolders: undefined as unknown,
  /**
   * Calls made to the configuration object's `update`, across every section
   * and scope `getConfiguration` has handed out. A test asserting that a
   * code path never writes to settings.json resets this and checks it stays
   * empty; nothing else needs to know a write happened.
   */
  configUpdates: [] as { section: string; key: string; value: unknown }[],
  getConfiguration: (section: string, _scope?: unknown) => ({
    get: (_key: string) => undefined as unknown,
    update: (key: string, value: unknown) => {
      workspace.configUpdates.push({ section, key, value });
      return Promise.resolve();
    },
  }),
  asRelativePath: (target: unknown, _includeWorkspaceFolder?: boolean): string =>
    typeof target === 'string' ? target : String((target as { fsPath?: string }).fsPath),
  onDidCloseTextDocument: (_listener: (document: unknown) => void) => ({
    dispose: () => undefined,
  }),
  /**
   * Workspace-folder changes. A test drives it by replacing this member with
   * its own recorder; the default only has to satisfy the registration the
   * sidebar provider makes when it is constructed.
   */
  onDidChangeWorkspaceFolders: (_listener: () => void) => ({
    dispose: () => undefined,
  }),
};

/**
 * The real EventEmitter, near enough: listeners are called synchronously in
 * registration order, which is what the extension host promises and all a
 * test needs to drive a change notification.
 */
export class EventEmitter<T> {
  private readonly listeners = new Set<(value: T) => void>();

  readonly event = (listener: (value: T) => void): { dispose: () => void } => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };

  fire(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }

  dispose(): void {
    this.listeners.clear();
  }
}

export const ViewColumn = { Active: -1 } as const;
export const TextEditorRevealType = { InCenter: 2 } as const;

export class Uri {
  private constructor(readonly fsPath: string) {}
  static file(path: string): Uri {
    return new Uri(path);
  }
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

export class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}

export class Selection extends Range {}

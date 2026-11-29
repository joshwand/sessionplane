// Stands in for the `vscode` module under vitest, which runs outside the
// extension host. Only the members chat-panel.ts touches at import time are
// here; anything a test actually drives is passed in as a fake instead.

/**
 * Mutable stand-ins a test can point at its own fakes. The extension host
 * members are read through this object at call time, so a test can set
 * `window.activeTextEditor` or `workspace.workspaceFolders` before driving the
 * code under test and reset it afterwards.
 */
let customEditorProvider: import('vscode').CustomReadonlyEditorProvider | undefined;
let customEditorOptions: import('vscode').CustomEditorProviderOptions | undefined;
export const customPanels = new Map<string, { panel: import('vscode').WebviewPanel; preview: boolean }>();

/** Options used by the most recently registered custom editor provider. */
export function customEditorProviderOptions(): import('vscode').CustomEditorProviderOptions | undefined {
  return customEditorOptions;
}

export const window = {
  registerCustomEditorProvider: (
    _viewType: string,
    provider: import('vscode').CustomReadonlyEditorProvider,
    options?: import('vscode').CustomEditorProviderOptions,
  ) => {
    customEditorProvider = provider;
    customEditorOptions = options;
    customPanels.clear();
    return { dispose: () => { customEditorProvider = undefined; customEditorOptions = undefined; customPanels.clear(); } };
  },
  /** Tab events. A test fires `tabEvents` with closed tabs to drive the tab listener. */
  tabGroups: {
    /** Tab groups; a test fills `all` with groups of tabs to model restored tabs. */
    all: [] as { tabs: readonly unknown[] }[],
    onDidChangeTabs: (listener: (event: { closed: readonly unknown[] }) => void) => {
      return tabEvents.event(listener);
    },
  },
  createWebviewPanel: () => {
    throw new Error('createWebviewPanel is not available outside the extension host');
  },
  showInformationMessage: () => Promise.resolve(undefined),
  showErrorMessage: (message: string) => {
    window.errors.push(message);
    return Promise.resolve(undefined);
  },
  /** The active VS Code window receives permission toasts; inactive windows do not queue them. */
  state: { focused: true },
  /** Source for window focus changes; a test fires `windowStateEvents` after flipping `state.focused`. */
  onDidChangeWindowState: (listener: (state: { focused: boolean }) => void) => {
    return windowStateEvents.event(listener);
  },
  showWarningMessage: (message: string) => {
    window.warnings.push(message);
    return Promise.resolve(undefined);
  },
  showTextDocument: () => Promise.resolve(undefined),
  /** Messages showWarningMessage was called with, in order. */
  warnings: [] as string[],
  /** Messages showErrorMessage was called with, in order. */
  errors: [] as string[],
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
  executeCommand: async (command: string, ...args: unknown[]): Promise<unknown> => {
    commands.executed.push({ command, args });
    if (command === 'vscode.openWith' && customEditorProvider) {
      const [uri, , options] = args as [import('vscode').Uri, string, { preview: boolean }];
      const key = uri.path;
      const existing = customPanels.get(key);
      if (existing) {
        if (!options.preview) existing.preview = false;
        existing.panel.reveal();
        return;
      }
      if (options.preview) {
        for (const [oldKey, entry] of customPanels) {
          if (entry.preview) { entry.panel.dispose(); customPanels.delete(oldKey); }
        }
      }
      const panel = window.createWebviewPanel() as unknown as import('vscode').WebviewPanel;
      customPanels.set(key, { panel, preview: options.preview });
      panel.onDidDispose(() => customPanels.delete(key));
      const token = {} as import('vscode').CancellationToken;
      const document = await customEditorProvider.openCustomDocument(uri, {}, token);
      await customEditorProvider.resolveCustomEditor(document, panel, token);
    }
    return Promise.resolve(undefined);
  },
};

/** `vscode.env`. A test sets `env.remoteName` before constructing the code under test to simulate a remote window. */
export const env = {
  remoteName: undefined as string | undefined,
};

export const workspace = {
  findFiles: (_include: unknown, _exclude?: unknown, _maxResults?: number) =>
    Promise.resolve([] as { fsPath: string }[]),
  openTextDocument: () => Promise.resolve(undefined),
  workspaceFolders: undefined as unknown,
  getWorkspaceFolder: (_uri: unknown) => undefined as unknown,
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
  onDidChangeConfiguration: (_listener: (event: { affectsConfiguration: (section: string) => boolean }) => void) => ({
    dispose: () => undefined,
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

/** Source for `window.onDidChangeWindowState`. */
export const windowStateEvents = new EventEmitter<{ focused: boolean }>();

/** Source for `window.tabGroups.onDidChangeTabs`. */
export const tabEvents = new EventEmitter<{ closed: readonly unknown[] }>();

/** vscode.TabInputCustom: the input of a custom-editor tab. */
export class TabInputCustom {
  constructor(readonly uri: Uri, readonly viewType: string) {}
}

export const ViewColumn = { Active: -1 } as const;
export const TextEditorRevealType = { InCenter: 2 } as const;

export class Uri {
  private constructor(readonly fsPath: string, readonly scheme = 'file') {}
  get path(): string { return this.fsPath; }
  static from(parts: { scheme: string; path: string }): Uri { return new Uri(parts.path, parts.scheme); }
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

// Stands in for the `vscode` module under vitest, which runs outside the
// extension host. Only the members chat-panel.ts touches at import time are
// here; anything a test actually drives is passed in as a fake instead.

export const window = {
  createWebviewPanel: () => {
    throw new Error('createWebviewPanel is not available outside the extension host');
  },
  showInformationMessage: () => Promise.resolve(undefined),
  showWarningMessage: () => Promise.resolve(undefined),
  showTextDocument: () => Promise.resolve(undefined),
};

export const workspace = {
  findFiles: () => Promise.resolve([]),
  openTextDocument: () => Promise.resolve(undefined),
  workspaceFolders: undefined,
};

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

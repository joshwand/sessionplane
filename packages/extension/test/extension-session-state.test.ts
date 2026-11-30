// The pin/archive globalState controller `createSessionStateController`
// factors out of `activate` because activate itself needs a daemon script on
// disk and a real command-registering vscode host before it will do anything
// — there is no harness for that in this suite (the existing pin commands
// have never been driven this way either). What is tested here is the state
// machine `activate` wires the pin and archive commands to: one pin list,
// two archive lists, the guard against redundant writes, archiving unpinning
// a pinned session, and the dead-id pruning both kinds of mark go through
// when the session list comes back from the daemon.

import { beforeEach, describe, expect, it } from 'vitest';

import { archiveGroupWithConfirm, createSessionStateController } from '../src/extension.js';

/** globalState stand-in: a plain map behind the get/update shape extension.ts calls. */
function fakeGlobalState(seed: Record<string, unknown> = {}) {
  const stored = new Map<string, unknown>(Object.entries(seed));
  return {
    get: <T>(key: string, fallback: T): T => (stored.get(key) as T | undefined) ?? fallback,
    update: (key: string, value: unknown): Promise<void> => {
      stored.set(key, value);
      return Promise.resolve();
    },
    stored,
  };
}

function fakeContext(seed: Record<string, unknown> = {}) {
  return { globalState: fakeGlobalState(seed) } as unknown as import('vscode').ExtensionContext;
}

describe('createSessionStateController', () => {
  let pinPushes: string[][];
  let archivePushes: { archived: string[]; unarchived: string[] }[];

  beforeEach(() => {
    pinPushes = [];
    archivePushes = [];
  });

  function controller(context: import('vscode').ExtensionContext) {
    return createSessionStateController(context, () => ({
      setPinnedSessionIds: (ids: readonly string[]) => pinPushes.push([...ids]),
      setArchivedSessionIds: (archivedIds: readonly string[], unarchivedIds: readonly string[]) =>
        archivePushes.push({ archived: [...archivedIds], unarchived: [...unarchivedIds] }),
    }));
  }

  it('pushes the state already in globalState on activation', () => {
    const context = fakeContext({
      'sessionplane.pinnedSessions': ['a'],
      'sessionplane.archivedSessions': ['b'],
      'sessionplane.unarchivedSessions': ['c'],
    });
    controller(context).pushInitial();

    expect(pinPushes).toEqual([['a']]);
    expect(archivePushes).toEqual([{ archived: ['b'], unarchived: ['c'] }]);
  });

  it('adds and drops a pin, leaving the rest of the list as it was', async () => {
    const context = fakeContext();
    const c = controller(context);
    await c.setPinned('a', true);
    await c.setPinned('b', true);
    await c.setPinned('a', false);

    expect(pinPushes).toEqual([['a'], ['a', 'b'], ['b']]);
    expect(context.globalState.get('sessionplane.pinnedSessions', [])).toEqual(['b']);
  });

  it('does not write or push when a pin is already in the state asked for', async () => {
    const context = fakeContext({ 'sessionplane.pinnedSessions': ['a'] });
    const c = controller(context);
    await c.setPinned('a', true);
    await c.setPinned('gone', false);

    expect(pinPushes).toEqual([]);
  });

  it('archives a session onto the archived list and off the unarchived one', async () => {
    const context = fakeContext({ 'sessionplane.unarchivedSessions': ['a'] });
    const c = controller(context);
    await c.setArchived('a', true);

    expect(archivePushes).toEqual([{ archived: ['a'], unarchived: [] }]);
    expect(context.globalState.get('sessionplane.archivedSessions', [])).toEqual(['a']);
    expect(context.globalState.get('sessionplane.unarchivedSessions', [])).toEqual([]);
  });

  it('unarchives a session onto the unarchived list and off the archived one', async () => {
    const context = fakeContext({ 'sessionplane.archivedSessions': ['a'] });
    const c = controller(context);
    await c.setArchived('a', false);

    expect(archivePushes).toEqual([{ archived: [], unarchived: ['a'] }]);
  });

  it('does not write or push when a session already has the archive state asked for', async () => {
    const context = fakeContext({ 'sessionplane.archivedSessions': ['a'] });
    const c = controller(context);
    await c.setArchived('a', true);

    expect(archivePushes).toEqual([]);
  });

  it('unpins a session when archiving it, through the pin setter so the view is pushed for both', async () => {
    const context = fakeContext({ 'sessionplane.pinnedSessions': ['a'] });
    const c = controller(context);
    await c.setArchived('a', true);

    expect(archivePushes).toEqual([{ archived: ['a'], unarchived: [] }]);
    expect(pinPushes).toEqual([[]]);
    expect(context.globalState.get('sessionplane.pinnedSessions', [])).toEqual([]);
  });

  it('leaves an unpinned session unpinned when archiving it: no redundant pin push', async () => {
    const context = fakeContext();
    const c = controller(context);
    await c.setArchived('a', true);

    expect(pinPushes).toEqual([]);
  });

  it('does not touch pins when unarchiving', async () => {
    const context = fakeContext({ 'sessionplane.pinnedSessions': ['a'], 'sessionplane.archivedSessions': ['a'] });
    const c = controller(context);
    await c.setArchived('a', false);

    expect(pinPushes).toEqual([]);
    expect(context.globalState.get('sessionplane.pinnedSessions', [])).toEqual(['a']);
  });

  it('unarchives a session that is in neither list, recording the exemption', async () => {
    // This is the case the auto-archive heuristic creates: a session reads as
    // archived in the merged tree without ever having been added to the
    // manual archived list, so the old guard (checking only that list) saw
    // the call as a no-op and silently dropped the unarchive.
    const context = fakeContext();
    const c = controller(context);
    await c.setArchived('a', false);

    expect(archivePushes).toEqual([{ archived: [], unarchived: ['a'] }]);
    expect(context.globalState.get('sessionplane.unarchivedSessions', [])).toEqual(['a']);
  });

  it('does not write or push when re-issuing that same unarchive call', async () => {
    const context = fakeContext();
    const c = controller(context);
    await c.setArchived('a', false);
    await c.setArchived('a', false);

    expect(archivePushes).toEqual([{ archived: [], unarchived: ['a'] }]);
  });

  it('drops a removed session from both archive lists without moving it to the other', async () => {
    const context = fakeContext({
      'sessionplane.archivedSessions': ['a', 'b'],
      'sessionplane.unarchivedSessions': ['c'],
    });
    const c = controller(context);
    await c.dropArchived('a');
    await c.dropArchived('c');

    expect(archivePushes).toEqual([{ archived: ['b'], unarchived: ['c'] }, { archived: ['b'], unarchived: [] }]);
  });

  it('does not write or push when the removed session named neither archive list', async () => {
    const context = fakeContext({ 'sessionplane.archivedSessions': ['a'] });
    const c = controller(context);
    await c.dropArchived('gone');

    expect(archivePushes).toEqual([]);
  });

  it('prunes ids from all three lists that no live session still names', async () => {
    const context = fakeContext({
      'sessionplane.pinnedSessions': ['a', 'gone-pin'],
      'sessionplane.archivedSessions': ['b', 'gone-archived'],
      'sessionplane.unarchivedSessions': ['c', 'gone-unarchived'],
    });
    const c = controller(context);
    await c.pruneAgainst([{ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'c' }]);

    expect(pinPushes).toEqual([['a']]);
    expect(archivePushes).toEqual([{ archived: ['b'], unarchived: ['c'] }]);
  });

  it('does not write or push when nothing in any list is dead', async () => {
    const context = fakeContext({
      'sessionplane.pinnedSessions': ['a'],
      'sessionplane.archivedSessions': ['b'],
      'sessionplane.unarchivedSessions': ['c'],
    });
    const c = controller(context);
    await c.pruneAgainst([{ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'c' }]);

    expect(pinPushes).toEqual([]);
    expect(archivePushes).toEqual([]);
  });

  describe('archiveMany', () => {
    it('archives every id in one write and one push, not one of each per id', async () => {
      const context = fakeContext({ 'sessionplane.unarchivedSessions': ['a'] });
      const c = controller(context);
      await c.archiveMany(['a', 'b', 'c']);

      expect(archivePushes).toEqual([{ archived: ['a', 'b', 'c'], unarchived: [] }]);
      expect(context.globalState.get('sessionplane.archivedSessions', [])).toEqual(['a', 'b', 'c']);
      expect(context.globalState.get('sessionplane.unarchivedSessions', [])).toEqual([]);
    });

    it('unpins every id that was pinned, through the same bulk pin setter, in one push', async () => {
      const context = fakeContext({ 'sessionplane.pinnedSessions': ['a', 'b', 'keep'] });
      const c = controller(context);
      await c.archiveMany(['a', 'b']);

      expect(pinPushes).toEqual([['keep']]);
      expect(context.globalState.get('sessionplane.pinnedSessions', [])).toEqual(['keep']);
    });

    it('leaves already-pinned-nothing alone: no redundant pin push', async () => {
      const context = fakeContext();
      const c = controller(context);
      await c.archiveMany(['a', 'b']);

      expect(pinPushes).toEqual([]);
    });

    it('does not write or push when every id already reads as archived', async () => {
      const context = fakeContext({ 'sessionplane.archivedSessions': ['a', 'b'] });
      const c = controller(context);
      await c.archiveMany(['a', 'b']);

      expect(archivePushes).toEqual([]);
    });

    it('is a no-op on an empty set', async () => {
      const context = fakeContext();
      const c = controller(context);
      await c.archiveMany([]);

      expect(archivePushes).toEqual([]);
      expect(pinPushes).toEqual([]);
    });

    it('stores a duplicate id once, whether repeated within the call or already archived', async () => {
      const context = fakeContext({ 'sessionplane.archivedSessions': ['a'] });
      const c = controller(context);
      await c.archiveMany(['a', 'b', 'b']);

      expect(context.globalState.get('sessionplane.archivedSessions', [])).toEqual(['a', 'b']);
      expect(archivePushes).toEqual([{ archived: ['a', 'b'], unarchived: [] }]);
    });

    it('archives an id naming no live session, leaving pruneAgainst to clean it up later', async () => {
      const context = fakeContext();
      const c = controller(context);
      await c.archiveMany(['dead']);

      expect(context.globalState.get('sessionplane.archivedSessions', [])).toEqual(['dead']);

      archivePushes = [];
      pinPushes = [];
      await c.pruneAgainst([{ sessionId: 'a' }]);

      expect(context.globalState.get('sessionplane.archivedSessions', [])).toEqual([]);
      expect(archivePushes).toEqual([{ archived: [], unarchived: [] }]);
    });
  });
});

describe('archiveGroupWithConfirm', () => {
  function fakeArchiveMany() {
    const calls: string[][] = [];
    return {
      calls,
      archiveMany: (sessionIds: readonly string[]): Promise<void> => {
        calls.push([...sessionIds]);
        return Promise.resolve();
      },
    };
  }

  it('applies the bulk archive once the confirmation is accepted', async () => {
    const sessionState = fakeArchiveMany();
    await archiveGroupWithConfirm(
      sessionState,
      () => Promise.resolve(true),
      'alpha',
      ['a', 'b'],
    );

    expect(sessionState.calls).toEqual([['a', 'b']]);
  });

  it('does nothing at all when the confirmation is dismissed', async () => {
    const sessionState = fakeArchiveMany();
    await archiveGroupWithConfirm(
      sessionState,
      () => Promise.resolve(false),
      'alpha',
      ['a', 'b'],
    );

    expect(sessionState.calls).toEqual([]);
  });

  it('hands the confirmation the project name and the exact session count', async () => {
    const sessionState = fakeArchiveMany();
    const asked: { projectName: string; count: number }[] = [];
    await archiveGroupWithConfirm(
      sessionState,
      (projectName, count) => {
        asked.push({ projectName, count });
        return Promise.resolve(true);
      },
      'alpha',
      ['a', 'b', 'c'],
    );

    expect(asked).toEqual([{ projectName: 'alpha', count: 3 }]);
  });

  it('does not even ask when there is nothing to archive', async () => {
    const sessionState = fakeArchiveMany();
    let asked = false;
    await archiveGroupWithConfirm(
      sessionState,
      () => {
        asked = true;
        return Promise.resolve(true);
      },
      'alpha',
      [],
    );

    expect(asked).toBe(false);
    expect(sessionState.calls).toEqual([]);
  });
});

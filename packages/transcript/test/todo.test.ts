// The checklist source (D11): TodoWrite tool calls reduced into `todo` items.
//
// The shapes here are the ones the tool actually emits. Every entry in the
// local corpus is `{content, status, activeForm}` with status drawn from
// pending / in_progress / completed, and each call restates the whole list
// rather than sending a delta — which is what makes the "M of N" a property of
// a single record and the card reconstructible the moment the call is written,
// before its result comes back.

import { describe, expect, it } from 'vitest';

import { ChainReducer, parseTodoEntries } from '../src/reduce.js';
import { parseLine } from '../src/parser.js';
import { isRecordLine } from '../src/tree.js';

function record(obj: object) {
  const parsed = parseLine(JSON.stringify(obj));
  if (parsed === null || !isRecordLine(parsed)) throw new Error('fixture line is not a record');
  return parsed;
}

function todoCall(id: string, todos: unknown, timestamp?: string) {
  return record({
    type: 'assistant',
    uuid: `a-${id}`,
    ...(timestamp === undefined ? {} : { timestamp }),
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos } }],
    },
  });
}

const THREE_ITEM_LIST = [
  { content: 'Characterize the source', status: 'completed', activeForm: 'Characterizing the source' },
  { content: 'Build the card', status: 'in_progress', activeForm: 'Building the card' },
  { content: 'Run the suite', status: 'pending', activeForm: 'Running the suite' },
];

describe('parseTodoEntries', () => {
  it('reads the tool shape, keeping the three-state vocabulary verbatim', () => {
    expect(parseTodoEntries({ todos: THREE_ITEM_LIST })).toEqual([
      {
        content: 'Characterize the source',
        status: 'completed',
        activeForm: 'Characterizing the source',
      },
      { content: 'Build the card', status: 'in_progress', activeForm: 'Building the card' },
      { content: 'Run the suite', status: 'pending', activeForm: 'Running the suite' },
    ]);
  });

  it('accepts an entry with no activeForm, as the older tool schema wrote them', () => {
    const entries = parseTodoEntries({ todos: [{ content: 'Ship it', status: 'pending', id: '1', priority: 'high' }] });
    expect(entries).toEqual([{ content: 'Ship it', status: 'pending' }]);
  });

  it('reads an empty list as an empty checklist rather than as unparseable', () => {
    expect(parseTodoEntries({ todos: [] })).toEqual([]);
  });

  it('rejects the whole call when any one entry is unreadable, so no count is invented', () => {
    // Nine good entries and one bad one must not render as a confident count
    // over nine, because the tool wrote ten.
    const todos = [
      ...Array.from({ length: 9 }, (_, i) => ({
        content: `item ${i}`,
        status: 'completed',
        activeForm: `doing item ${i}`,
      })),
      { content: 'item 9', status: 'almost-done', activeForm: 'doing item 9' },
    ];
    expect(parseTodoEntries({ todos })).toBeUndefined();
  });

  it('rejects inputs that are not a todo list at all', () => {
    expect(parseTodoEntries(undefined)).toBeUndefined();
    expect(parseTodoEntries(null)).toBeUndefined();
    expect(parseTodoEntries('todos')).toBeUndefined();
    expect(parseTodoEntries({})).toBeUndefined();
    expect(parseTodoEntries({ todos: 'one, two' })).toBeUndefined();
    expect(parseTodoEntries({ todos: [null] })).toBeUndefined();
    expect(parseTodoEntries({ todos: [{ content: '', status: 'pending' }] })).toBeUndefined();
    expect(parseTodoEntries({ todos: [{ status: 'pending' }] })).toBeUndefined();
    expect(parseTodoEntries({ todos: [{ content: 'x' }] })).toBeUndefined();
  });
});

describe('reducing TodoWrite calls', () => {
  it('emits a todo item, not a generic tool row, and does so on the call alone', () => {
    const reducer = new ChainReducer();
    const { appended } = reducer.feed(todoCall('t1', THREE_ITEM_LIST, '2026-08-13T09:00:00.000Z'));

    // One item, appended by the tool_use record — the tool_result has not been
    // fed yet, which is the whole point: the card is live during the turn.
    expect(appended).toHaveLength(1);
    const item = appended[0]!;
    expect(item.kind).toBe('todo');
    expect(item.kind === 'todo' && item.id).toBe('t1');
    expect(item.kind === 'todo' && item.entries).toHaveLength(3);
    expect(item.timestamp).toBe('2026-08-13T09:00:00.000Z');
    expect(reducer.items.some((i) => i.kind === 'tool')).toBe(false);
  });

  it('keeps one item per call, so the checklist has a history rather than a single mutating row', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      todoCall('t1', [
        { content: 'a', status: 'in_progress', activeForm: 'doing a' },
        { content: 'b', status: 'pending', activeForm: 'doing b' },
      ]),
    );
    reducer.feed(
      todoCall('t2', [
        { content: 'a', status: 'completed', activeForm: 'doing a' },
        { content: 'b', status: 'in_progress', activeForm: 'doing b' },
      ]),
    );

    const todos = reducer.items.filter((i) => i.kind === 'todo');
    expect(todos).toHaveLength(2);
    expect(todos.map((i) => i.id)).toEqual(['t1', 't2']);
    // Nothing in the item says which is current: that is the view's to derive,
    // because a backward page is reduced by a reducer that cannot see below it.
    expect(todos.every((i) => !('superseded' in i))).toBe(true);
  });

  it('lets the list shrink between calls, since each call restates it whole', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      todoCall('t1', [
        { content: 'a', status: 'completed', activeForm: 'doing a' },
        { content: 'b', status: 'pending', activeForm: 'doing b' },
        { content: 'c', status: 'pending', activeForm: 'doing c' },
      ]),
    );
    reducer.feed(todoCall('t2', [{ content: 'a', status: 'completed', activeForm: 'doing a' }]));

    const todos = reducer.items.filter((i) => i.kind === 'todo');
    expect(todos[0]!.kind === 'todo' && todos[0]!.entries).toHaveLength(3);
    expect(todos[1]!.kind === 'todo' && todos[1]!.entries).toHaveLength(1);
  });

  it('emits an empty item for a call that clears the checklist, retiring the one before it', () => {
    const reducer = new ChainReducer();
    reducer.feed(todoCall('t1', THREE_ITEM_LIST));
    const { appended } = reducer.feed(todoCall('t2', []));

    // Dropping the clearing call would leave t1 as the newest item, and the
    // view would keep presenting a discarded list as the plan in force.
    expect(appended).toHaveLength(1);
    expect(appended[0]!.kind === 'todo' && appended[0]!.entries).toEqual([]);
    expect(reducer.items.map((i) => i.id)).toEqual(['t1', 't2']);
  });

  it('falls back to the raw tool row when the input does not parse, losing nothing', () => {
    const reducer = new ChainReducer();
    reducer.feed(todoCall('t1', [{ content: 'a', status: 'blocked' }]));

    const item = reducer.items[0]!;
    expect(item.kind).toBe('tool');
    expect(item.kind === 'tool' && item.name).toBe('TodoWrite');
    expect(item.kind === 'tool' && item.input).toEqual({ todos: [{ content: 'a', status: 'blocked' }] });
  });

  it('drops the tool_result for a checklist call, whose text says only that it was written', () => {
    const reducer = new ChainReducer();
    reducer.feed(todoCall('t1', THREE_ITEM_LIST));
    const { appended, updated } = reducer.feed(
      record({
        type: 'user',
        uuid: 'r1',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              content: 'Todos have been modified successfully.',
            },
          ],
        },
      }),
    );
    expect(appended).toEqual([]);
    expect(updated).toEqual([]);
    expect(reducer.items).toHaveLength(1);
  });

  it('leaves a non-checklist tool call alone', () => {
    const reducer = new ChainReducer();
    reducer.feed(
      record({
        type: 'assistant',
        uuid: 'a1',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }],
        },
      }),
    );
    expect(reducer.items[0]?.kind).toBe('tool');
  });
});

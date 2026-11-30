// The plan card (D11): the three checklist states, the "M of N done" count,
// which revision renders open, and the ordinary case where a turn has no
// checklist at all and the card must take no room.

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ChatItem, TodoEntry } from '@sessionplane/protocol';

import { ChatItemView, OpenTodosProvider } from '../src/blocks.js';
import { groupRows, openTodoIds, summarizeItems } from '../src/folds.js';
import { PlanCard, entryLabel, planCountText, supersededText } from '../src/PlanCard.js';

afterEach(cleanup);

const MIXED: TodoEntry[] = [
  { content: 'Characterize the source', status: 'completed', activeForm: 'Characterizing the source' },
  { content: 'Build the card', status: 'in_progress', activeForm: 'Building the card' },
  { content: 'Run the suite', status: 'pending', activeForm: 'Running the suite' },
  { content: 'Report back', status: 'pending', activeForm: 'Reporting back' },
];

function todoItem(id: string, entries: TodoEntry[]): ChatItem {
  return { kind: 'todo', id, entries };
}

describe('checklist counting', () => {
  it('counts only completed entries toward "M of N done"', () => {
    expect(planCountText(MIXED)).toBe('1 of 4 done');
  });

  it('counts an untouched list and a finished one at both ends', () => {
    expect(planCountText(MIXED.map((e) => ({ ...e, status: 'pending' as const })))).toBe('0 of 4 done');
    expect(planCountText(MIXED.map((e) => ({ ...e, status: 'completed' as const })))).toBe('4 of 4 done');
  });

  it('does not count the in-progress entry as done', () => {
    expect(planCountText([{ content: 'a', status: 'in_progress', activeForm: 'doing a' }])).toBe(
      '0 of 1 done',
    );
  });
});

describe('entry wording', () => {
  it('uses the progressive form for the entry being worked on', () => {
    expect(entryLabel({ content: 'Build the card', status: 'in_progress', activeForm: 'Building the card' })).toBe(
      'Building the card',
    );
  });

  it('uses the imperative form for entries not being worked on', () => {
    expect(entryLabel({ content: 'Run the suite', status: 'pending', activeForm: 'Running the suite' })).toBe(
      'Run the suite',
    );
    expect(entryLabel({ content: 'Ship it', status: 'completed', activeForm: 'Shipping it' })).toBe('Ship it');
  });

  it('falls back to the imperative form when the older schema gave no progressive one', () => {
    expect(entryLabel({ content: 'Ship it', status: 'in_progress' })).toBe('Ship it');
  });
});

describe('the open plan card', () => {
  it('renders one row per entry, each carrying its state', () => {
    const { container } = render(<PlanCard entries={MIXED} />);
    const rows = container.querySelectorAll('.plan-entry');
    expect(rows).toHaveLength(4);
    expect(container.querySelectorAll('.plan-completed')).toHaveLength(1);
    expect(container.querySelectorAll('.plan-in_progress')).toHaveLength(1);
    expect(container.querySelectorAll('.plan-pending')).toHaveLength(2);
  });

  it('shows the three states in words as well as in glyphs', () => {
    const { container } = render(<PlanCard entries={MIXED} />);
    const states = [...container.querySelectorAll('.plan-entry-state')].map((n) => n.textContent);
    expect(states).toEqual(['done', 'in progress', 'not started', 'not started']);
    const glyphs = [...container.querySelectorAll('.plan-entry-glyph')].map((n) => n.textContent);
    expect(glyphs).toEqual(['✓', '◐', '○', '○']);
  });

  it('leads with the count', () => {
    const { container } = render(<PlanCard entries={MIXED} />);
    expect(container.querySelector('.plan-checklist-count')?.textContent).toBe('1 of 4 done');
  });
});

describe('a superseded plan card', () => {
  it('collapses to the one line it was true for', () => {
    const { container } = render(<PlanCard entries={MIXED} open={false} />);
    expect(container.querySelector('.plan-superseded')?.textContent).toBe('Plan updated · 1 of 4 done');
    expect(container.querySelectorAll('.plan-entry')).toHaveLength(0);
  });

  it('states the count it stood at, not the current one', () => {
    expect(supersededText([{ content: 'a', status: 'completed' }])).toBe('Plan updated · 1 of 1 done');
  });
});

describe('the absent case', () => {
  it('says a cleared checklist was cleared, so the revision above stops reading as current', () => {
    const { container } = render(<PlanCard entries={[]} />);
    expect(container.querySelector('.plan-superseded')?.textContent).toBe('Plan cleared');
    expect(container.querySelectorAll('.plan-entry')).toHaveLength(0);
  });

  it('renders nothing for a cleared checklist that has itself been superseded', () => {
    expect(render(<PlanCard entries={[]} open={false} />).container.innerHTML).toBe('');
  });

  it('puts no checklist ids in play for a conversation that never wrote one', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'u1', text: 'go' },
      { kind: 'assistant-text', id: 'a1', text: 'done' },
      { kind: 'tool', id: 't1', name: 'Bash', input: {}, status: 'ok' },
    ];
    expect(openTodoIds(items).size).toBe(0);
  });
});

describe('which revision is current', () => {
  it('opens only the last checklist in the conversation', () => {
    const items: ChatItem[] = [
      todoItem('t1', MIXED),
      { kind: 'assistant-text', id: 'a1', text: 'working' },
      todoItem('t2', MIXED),
      todoItem('t3', MIXED),
    ];
    const open = openTodoIds(items);
    expect([...open]).toEqual(['t3']);
  });

  it('scopes to the chain it is given and does not reach into a subagent', () => {
    // A subagent panel derives its own set over the chain it draws, because
    // that chain can be a sidecar fetched on demand which never joins the
    // parent's item list. A walk from the parent would miss those entirely.
    const child = todoItem('child-1', MIXED);
    const items: ChatItem[] = [
      todoItem('parent-1', MIXED),
      {
        kind: 'subagent',
        id: 's1',
        agentType: 'Explore',
        description: 'look around',
        status: 'ok',
        items: [child],
      },
      todoItem('parent-2', MIXED),
    ];
    expect([...openTodoIds(items)]).toEqual(['parent-2']);
    expect([...openTodoIds([child])]).toEqual(['child-1']);
  });

  it('names at most one card, since only one list can be current', () => {
    const items: ChatItem[] = [todoItem('t1', MIXED), todoItem('t2', MIXED), todoItem('t3', MIXED)];
    expect(openTodoIds(items).size).toBe(1);
  });

  it('moves the open card when a later revision arrives, as a turn writes one', () => {
    const items: ChatItem[] = [todoItem('t1', MIXED)];
    expect([...openTodoIds(items)]).toEqual(['t1']);
    items.push(todoItem('t2', MIXED));
    expect([...openTodoIds(items)]).toEqual(['t2']);
  });

  it('reopens the right card when an older page is prepended below no longer applies', () => {
    // A backward page arrives above the loaded window. Its last checklist is
    // older than the one already on screen, so it must not steal the open slot.
    const loaded: ChatItem[] = [todoItem('new-1', MIXED)];
    const withPage: ChatItem[] = [todoItem('old-1', MIXED), todoItem('old-2', MIXED), ...loaded];
    expect([...openTodoIds(withPage)]).toEqual(['new-1']);
  });
});

describe('how a checklist sits among tool calls', () => {
  function tool(id: string): ChatItem {
    return { kind: 'tool', id, name: 'Read', input: {}, status: 'ok' };
  }

  // Accepted cost of showing the checklist where it was written, pinned here so
  // it stays a decision rather than drifting: a card interrupts a run of tool
  // calls, and the two halves it leaves can each be too short to fold. Five
  // calls that used to collapse into one row become five rows plus the card.
  // Folding the checklist away instead would defeat the point of the card.
  it('breaks a tool-call fold, which can leave both halves too short to collapse', () => {
    const items: ChatItem[] = [
      tool('r1'),
      tool('r2'),
      todoItem('p1', MIXED),
      tool('b1'),
      tool('b2'),
    ];
    const rows = groupRows(items);
    expect(rows.map((r) => r.kind)).toEqual(['item', 'item', 'item', 'item', 'item']);

    // The same five calls with no checklist between them are one folded row.
    const unbroken = groupRows([tool('r1'), tool('r2'), tool('r3'), tool('b1'), tool('b2')]);
    expect(unbroken.map((r) => r.kind)).toEqual(['tool-chain']);
  });

  it('still folds when the runs on either side are long enough', () => {
    const items: ChatItem[] = [
      tool('a1'),
      tool('a2'),
      tool('a3'),
      todoItem('p1', MIXED),
      tool('b1'),
      tool('b2'),
      tool('b3'),
    ];
    expect(groupRows(items).map((r) => r.kind)).toEqual(['tool-chain', 'item', 'tool-chain']);
  });

  it('counts a checklist call as a step, as the substrate’s own tool_uses does', () => {
    // A subagent row reads its step count from the SDK's usage.tool_uses while
    // the task is live and from this rollup afterwards. If the rollup skipped
    // checklist calls the number would drop when the task row went away.
    const withChecklist = summarizeItems([tool('r1'), todoItem('p1', MIXED), tool('r2')]);
    expect(withChecklist.stepCount).toBe(3);
    expect(withChecklist.toolNames).toContain('TodoWrite');
  });
});

describe('the card in the transcript', () => {
  it('renders open when the conversation says it is current', () => {
    const item = todoItem('t2', MIXED);
    const { container } = render(
      <OpenTodosProvider value={new Set(['t2'])}>
        <ChatItemView item={item} />
      </OpenTodosProvider>,
    );
    expect(container.querySelectorAll('.plan-entry')).toHaveLength(4);
  });

  it('renders collapsed when a later revision has replaced it', () => {
    const item = todoItem('t1', MIXED);
    const { container } = render(
      <OpenTodosProvider value={new Set(['t2'])}>
        <ChatItemView item={item} />
      </OpenTodosProvider>,
    );
    expect(container.querySelector('.plan-superseded')?.textContent).toBe('Plan updated · 1 of 4 done');
  });

  it('renders open with no provider above it, having nothing to be superseded by', () => {
    const { container } = render(<ChatItemView item={todoItem('t1', MIXED)} />);
    expect(container.querySelectorAll('.plan-entry')).toHaveLength(4);
  });

  it('opens a subagent panel’s own current checklist, which the parent set never names', () => {
    // The parent conversation's set cannot contain these ids: a subagent chain
    // fetched from its sidecar is not in the parent's item list. The panel has
    // to scope its own, or every nested card draws as superseded.
    const item: ChatItem = {
      kind: 'subagent',
      id: 's1',
      agentType: 'Explore',
      description: 'look around',
      status: 'ok',
      items: [todoItem('c1', MIXED), todoItem('c2', MIXED)],
    };
    const { container } = render(
      <OpenTodosProvider value={new Set(['a-parent-item'])}>
        <ChatItemView item={item} />
      </OpenTodosProvider>,
    );
    expect(container.querySelectorAll('.plan-checklist-items')).toHaveLength(1);
    expect(container.querySelectorAll('.plan-superseded')).toHaveLength(1);
  });
});

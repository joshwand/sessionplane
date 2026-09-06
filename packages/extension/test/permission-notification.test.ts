// B15: the toast for a hidden chat panel offered Allow/Deny for every tool,
// including AskUserQuestion. Allowing that tool without an `answers` map runs
// it with no answer, so pressing Allow dismissed the question instead of
// answering it. The toast now carries the question's own options, and falls
// back to routing the user to the chat panel rather than to allow/deny.

import { describe, expect, it } from 'vitest';

import {
  MAX_MESSAGE_CHARS,
  MAX_OPTION_LABEL_CHARS,
  OPEN_CHAT_LABEL,
  PermissionNotificationController,
  planPermissionNotification,
  presentPermissionNotification,
  type PermissionNotificationDeps,
} from '../src/permission-notification.js';

const ASK = 'AskUserQuestion';

function singleQuestion(overrides: Record<string, unknown> = {}): unknown {
  return {
    questions: [
      {
        question: 'Which database?',
        header: 'Storage',
        multiSelect: false,
        options: [
          { label: 'Postgres', description: 'Relational' },
          { label: 'SQLite', description: 'Embedded' },
        ],
        ...overrides,
      },
    ],
  };
}

interface Recorded {
  shown: { message: string; items: string[] }[];
  responses: unknown[];
  opened: number;
}

function deps(press: (items: string[]) => string | undefined): {
  deps: PermissionNotificationDeps;
  recorded: Recorded;
} {
  const recorded: Recorded = { shown: [], responses: [], opened: 0 };
  return {
    recorded,
    deps: {
      show: (message: string, ...items: string[]) => {
        recorded.shown.push({ message, items });
        return Promise.resolve(press(items));
      },
      respond: (response) => recorded.responses.push(response),
      openChat: () => {
        recorded.opened += 1;
      },
    },
  };
}

describe('planPermissionNotification', () => {
  it('keeps allow/deny for an ordinary tool', () => {
    const plan = planPermissionNotification({ toolName: 'Bash', input: { command: 'ls' } });
    expect(plan.message).toBe('Agent session requests permission: Bash');
    expect(plan.choices.map((c) => c.label)).toEqual(['Allow', 'Deny', OPEN_CHAT_LABEL]);
  });

  it('offers a question its own options instead of allow/deny', () => {
    const plan = planPermissionNotification({ toolName: ASK, input: singleQuestion() });
    expect(plan.message).toBe('Agent question (Storage): Which database?');
    expect(plan.choices.map((c) => c.label)).toEqual(['Postgres', 'SQLite', OPEN_CHAT_LABEL]);
    expect(plan.choices.some((c) => c.label === 'Allow' || c.label === 'Deny')).toBe(false);
  });

  it('answers with the question-text -> label map the SDK expects', () => {
    const plan = planPermissionNotification({ toolName: ASK, input: singleQuestion() });
    const choice = plan.choices.find((c) => c.label === 'SQLite');
    expect(choice?.action).toEqual({
      kind: 'respond',
      behavior: 'allow',
      updatedInput: {
        questions: (singleQuestion() as { questions: unknown }).questions,
        answers: { 'Which database?': 'SQLite' },
      },
    });
  });

  it('names the agent even when the tool omitted the header chip', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: undefined }),
    });
    expect(plan.message).toBe('Agent question: Which database?');
  });

  it('drops an oversized header rather than crowding out the question', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: 'h'.repeat(150) }),
    });
    expect(plan.message).toBe('Agent question: Which database?');
  });

  it('routes a multi-select question to the chat panel', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ multiSelect: true }),
    });
    expect(plan.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('routes a multi-question set to the chat panel and says how many', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: {
        questions: [
          (singleQuestion() as { questions: unknown[] }).questions[0],
          { question: 'Which cache?', header: 'Cache', options: [{ label: 'Redis' }] },
        ],
      },
    });
    expect(plan.message).toBe('Agent question (Storage): Which database? (+1 more)');
    expect(plan.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('routes past the option-count cap', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({
        options: [{ label: 'a' }, { label: 'b' }, { label: 'c' }, { label: 'd' }],
      }),
    });
    expect(plan.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('routes when a label is too long to read as a button', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ options: [{ label: 'x'.repeat(40) }, { label: 'y' }] }),
    });
    expect(plan.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('routes when a label would be ambiguous with another button', () => {
    const collide = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ options: [{ label: OPEN_CHAT_LABEL }, { label: 'Other' }] }),
    });
    expect(collide.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
    const duplicate = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ options: [{ label: 'Same' }, { label: 'Same' }] }),
    });
    expect(duplicate.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('never offers allow/deny for an unparseable question', () => {
    const plan = planPermissionNotification({ toolName: ASK, input: { questions: 'nope' } });
    expect(plan.message).toBe('Agent has a question');
    expect(plan.choices.map((c) => c.label)).toEqual([OPEN_CHAT_LABEL]);
  });

  it('inlines a question that sits exactly on the option and label caps', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({
        options: [
          { label: 'x'.repeat(MAX_OPTION_LABEL_CHARS) },
          { label: 'b' },
          { label: 'c' },
        ],
      }),
    });
    expect(plan.choices.map((c) => c.label)).toEqual([
      'x'.repeat(MAX_OPTION_LABEL_CHARS),
      'b',
      'c',
      OPEN_CHAT_LABEL,
    ]);
  });

  it('elides a long question to one toast line', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: '', question: 'q'.repeat(400) }),
    });
    expect(plan.message.length).toBe(MAX_MESSAGE_CHARS);
    expect(plan.message.endsWith('…')).toBe(true);
  });

  it('leaves a question that just fits alone, and elides the next character up', () => {
    const room = MAX_MESSAGE_CHARS - 'Agent question: '.length;
    const fits = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: '', question: 'q'.repeat(room) }),
    });
    expect(fits.message).toBe(`Agent question: ${'q'.repeat(room)}`);
    expect(fits.message.endsWith('…')).toBe(false);
    const over = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: '', question: 'q'.repeat(room + 1) }),
    });
    expect(over.message).toBe(`Agent question: ${'q'.repeat(room - 1)}…`);
  });

  it('keeps the +N suffix when the question has to be elided around it', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: {
        questions: [
          { question: 'q'.repeat(400), header: '', options: [{ label: 'a' }, { label: 'b' }] },
          { question: 'second?', header: '', options: [{ label: 'c' }] },
        ],
      },
    });
    expect(plan.message.length).toBe(MAX_MESSAGE_CHARS);
    expect(plan.message.startsWith('Agent question: ')).toBe(true);
    expect(plan.message.endsWith('… (+1 more)')).toBe(true);
  });

  it('never cuts a surrogate pair in half', () => {
    const plan = planPermissionNotification({
      toolName: ASK,
      input: singleQuestion({ header: '', question: '🙂'.repeat(200) }),
    });
    expect(plan.message).not.toContain('�');
    expect([...plan.message].every((character) => character === '🙂' || !/[\ud800-\udfff]/.test(character))).toBe(
      true,
    );
  });
});

describe('Open Chat is never dropped from a question toast', () => {
  // AskUserQuestion always accepts free text: the SDK's own schema comment
  // for the tool's options field says "There should be no 'Other' option,
  // that will be provided automatically", and the webview's question card
  // (packages/webview/src/permissions.tsx) renders that free-text "Other"
  // entry unconditionally for every question, listed options or not. A toast
  // that shrinks to fit its option cap therefore has to keep Open Chat no
  // matter which option labels it drops — Open Chat is the only route to
  // that free-text input from the toast itself.
  const variants: { name: string; input: unknown }[] = [
    { name: 'one option short of the cap', input: singleQuestion({ options: [{ label: 'a' }] }) },
    {
      name: 'exactly at the cap',
      input: singleQuestion({ options: [{ label: 'a' }, { label: 'b' }, { label: 'c' }] }),
    },
    {
      name: 'one past the cap, routed entirely to chat',
      input: singleQuestion({
        options: [{ label: 'a' }, { label: 'b' }, { label: 'c' }, { label: 'd' }],
      }),
    },
    { name: 'multi-select, routed entirely to chat', input: singleQuestion({ multiSelect: true }) },
    {
      name: 'multi-question set, routed entirely to chat',
      input: {
        questions: [
          (singleQuestion() as { questions: unknown[] }).questions[0],
          { question: 'Which cache?', header: 'Cache', options: [{ label: 'Redis' }] },
        ],
      },
    },
    {
      name: 'oversized label, routed entirely to chat',
      input: singleQuestion({ options: [{ label: 'x'.repeat(40) }, { label: 'y' }] }),
    },
    {
      name: 'colliding label, routed entirely to chat',
      input: singleQuestion({ options: [{ label: OPEN_CHAT_LABEL }, { label: 'Other' }] }),
    },
    { name: 'unparseable question', input: { questions: 'nope' } },
  ];

  it.each(variants)('keeps Open Chat for: $name', ({ input }) => {
    const plan = planPermissionNotification({ toolName: ASK, input });
    expect(plan.choices.map((c) => c.label)).toContain(OPEN_CHAT_LABEL);
  });
});

describe('presentPermissionNotification', () => {
  it('sends the answer when an option button is pressed', async () => {
    const { deps: fake, recorded } = deps((items) => items[1]);
    await presentPermissionNotification({ toolName: ASK, input: singleQuestion() }, fake);
    expect(recorded.responses).toEqual([
      {
        behavior: 'allow',
        updatedInput: {
          questions: (singleQuestion() as { questions: unknown }).questions,
          answers: { 'Which database?': 'SQLite' },
        },
      },
    ]);
    expect(recorded.opened).toBe(0);
  });

  it('opens the chat panel without answering when routed there', async () => {
    const { deps: fake, recorded } = deps(() => OPEN_CHAT_LABEL);
    await presentPermissionNotification(
      { toolName: ASK, input: singleQuestion({ multiSelect: true }) },
      fake,
    );
    expect(recorded.responses).toEqual([]);
    expect(recorded.opened).toBe(1);
  });

  it('leaves the request parked when the toast is dismissed', async () => {
    const { deps: fake, recorded } = deps(() => undefined);
    await presentPermissionNotification({ toolName: ASK, input: singleQuestion() }, fake);
    expect(recorded.responses).toEqual([]);
    expect(recorded.opened).toBe(0);
  });

  it('still allows and denies an ordinary tool', async () => {
    const { deps: allowDeps, recorded: allowed } = deps(() => 'Allow');
    await presentPermissionNotification({ toolName: 'Bash', input: {} }, allowDeps);
    expect(allowed.responses).toEqual([{ behavior: 'allow' }]);
    const { deps: denyDeps, recorded: denied } = deps(() => 'Deny');
    await presentPermissionNotification({ toolName: 'Bash', input: {} }, denyDeps);
    expect(denied.responses).toEqual([{ behavior: 'deny' }]);
  });

  it('does not act on a toast that another window resolved while it was open', async () => {
    let choose: ((choice: string | undefined) => void) | undefined;
    const recorded: Recorded = { shown: [], responses: [], opened: 0 };
    const controller = new PermissionNotificationController();
    controller.present(
      { sessionId: 's1', requestId: 'r1', toolName: 'Bash', input: {} },
      {
        show: (message, ...items) => {
          recorded.shown.push({ message, items });
          return new Promise((resolve) => { choose = resolve; });
        },
        respond: (response) => recorded.responses.push(response),
        openChat: () => { recorded.opened += 1; },
      },
    );
    controller.resolve({ sessionId: 's1', requestId: 'r1' });
    choose?.('Allow');
    await Promise.resolve();
    expect(recorded.responses).toEqual([]);
    expect(recorded.opened).toBe(0);
  });

  it('does not show duplicate toasts for the same pending request', async () => {
    let resolveToast: ((choice: string | undefined) => void) | undefined;
    let shown = 0;
    const controller = new PermissionNotificationController();
    const request = { sessionId: 's1', requestId: 'r1', toolName: 'Bash', input: {} };
    const notificationDeps: PermissionNotificationDeps = {
      show: () => {
        shown += 1;
        return new Promise((resolve) => { resolveToast = resolve; });
      },
      respond: () => undefined,
      openChat: () => undefined,
    };
    controller.present(request, notificationDeps);
    controller.present(request, notificationDeps);
    expect(shown).toBe(1);
    resolveToast?.(undefined);
    await Promise.resolve();
  });
});

// The toast shown when a permission request arrives for a session whose chat
// panel is hidden or not open.
//
// Allow/Deny is the right vocabulary for a tool call, and the wrong one for
// AskUserQuestion: the SDK routes that tool through the same canUseTool round
// trip, but answering it means allowing with an `answers` map in updatedInput.
// A bare allow runs the tool with no answer, which reads to the agent as the
// user declining to choose — the question is destroyed rather than answered.
// So a question either gets its real options on the toast, or a toast that only
// offers the chat panel, never allow/deny.

import {
  ASK_USER_QUESTION_TOOL,
  askUserQuestionInput,
  parseAskUserQuestion,
  type AskUserQuestion,
} from '@sessionplane/protocol';

/** Button that takes the user to the chat panel, where any question is answerable. */
export const OPEN_CHAT_LABEL = 'Open Chat';

/**
 * Most option buttons a toast will carry. VS Code lays notification buttons out
 * on one row and collapses the overflow into a menu, so a long option list is
 * better served by the chat panel's card.
 */
export const MAX_NOTIFICATION_OPTIONS = 3;

/** Longest option label that still reads as a button rather than a paragraph. */
export const MAX_OPTION_LABEL_CHARS = 24;

/** Longest toast message before it is elided. */
export const MAX_MESSAGE_CHARS = 120;

/**
 * Least room a question gets after its prefix. A header long enough to squeeze
 * the question below this is dropped rather than allowed to crowd it out; the
 * tool's own schema calls for headers of twelve characters or fewer, but
 * nothing enforces that on the wire.
 */
const MIN_QUESTION_CHARS = 20;

export type NotificationAction =
  | { kind: 'respond'; behavior: 'allow' | 'deny'; updatedInput?: unknown; message?: string }
  | { kind: 'openChat' };

export interface NotificationChoice {
  label: string;
  action: NotificationAction;
}

export interface NotificationPlan {
  message: string;
  choices: NotificationChoice[];
}

export interface PermissionRequestSummary {
  toolName: string;
  input: unknown;
}

/** Identifies the daemon request a notification represents. */
export interface PermissionNotificationRequest extends PermissionRequestSummary {
  sessionId: string;
  requestId: string;
}

/**
 * What the toast should say and offer. Pure, so the decision is testable
 * without an extension host.
 */
export function planPermissionNotification(request: PermissionRequestSummary): NotificationPlan {
  if (request.toolName === ASK_USER_QUESTION_TOOL) return planQuestion(request.input);
  return {
    message: `Agent session requests permission: ${request.toolName}`,
    choices: [
      { label: 'Allow', action: { kind: 'respond', behavior: 'allow' } },
      { label: 'Deny', action: { kind: 'respond', behavior: 'deny' } },
      { label: OPEN_CHAT_LABEL, action: { kind: 'openChat' } },
    ],
  };
}

function planQuestion(input: unknown): NotificationPlan {
  const questions = parseAskUserQuestion(input);
  if (questions === undefined || questions[0] === undefined) {
    return { message: 'Agent has a question', choices: [routeToChat()] };
  }
  const first = questions[0];
  const message = questionMessage(first, questions.length);
  const inline = inlineChoices(input, questions);
  if (inline === undefined) return { message, choices: [routeToChat()] };
  return { message, choices: [...inline, routeToChat()] };
}

function routeToChat(): NotificationChoice {
  return { label: OPEN_CHAT_LABEL, action: { kind: 'openChat' } };
}

/**
 * The question on one toast line. A notification arrives with nothing around it
 * to say where it came from, so the text names the agent before it asks — a
 * bare "Which database?" among the editor's other toasts says nothing about who
 * wants an answer.
 */
function questionMessage(question: AskUserQuestion, total: number): string {
  const suffix = total > 1 ? ` (+${total - 1} more)` : '';
  let prefix = question.header.length > 0 ? `Agent question (${question.header}): ` : QUESTION_PREFIX;
  if (MAX_MESSAGE_CHARS - prefix.length - suffix.length < MIN_QUESTION_CHARS) prefix = QUESTION_PREFIX;
  const room = MAX_MESSAGE_CHARS - prefix.length - suffix.length;
  return `${prefix}${elide(question.question, room)}${suffix}`;
}

/** Prefix for a question with no header chip, and the fallback for an oversized one. */
const QUESTION_PREFIX = 'Agent question: ';

/**
 * Cuts `text` to `room` characters, ellipsis included. Counted in code points
 * rather than UTF-16 units so the cut never lands inside a surrogate pair and
 * leaves half an emoji before the ellipsis.
 */
function elide(text: string, room: number): string {
  const characters = [...text];
  if (characters.length <= room) return text;
  return `${characters.slice(0, room - 1).join('')}…`;
}

/**
 * One button per option, or undefined when the question does not fit a toast:
 * more than one question, a multi-select (the toast cannot express a
 * combination), too many or too-long options, or labels that collide with each
 * other or with the Open Chat button, which would make the returned label
 * ambiguous.
 */
function inlineChoices(
  input: unknown,
  questions: AskUserQuestion[],
): NotificationChoice[] | undefined {
  if (questions.length !== 1) return undefined;
  const question = questions[0];
  if (question === undefined || question.multiSelect) return undefined;
  const { options } = question;
  if (options.length === 0 || options.length > MAX_NOTIFICATION_OPTIONS) return undefined;
  const labels = new Set<string>([OPEN_CHAT_LABEL]);
  for (const option of options) {
    if (option.label.length === 0 || option.label.length > MAX_OPTION_LABEL_CHARS) return undefined;
    if (labels.has(option.label)) return undefined;
    labels.add(option.label);
  }
  return options.map((option) => ({
    label: option.label,
    action: {
      kind: 'respond',
      behavior: 'allow',
      updatedInput: askUserQuestionInput(input, questions, [option.label]),
    },
  }));
}

export interface PermissionNotificationDeps {
  /** Shows the toast and resolves with the label the user pressed, if any. */
  show(message: string, ...items: string[]): Thenable<string | undefined>;
  /**
   * Answers the parked canUseTool request. The caller must forward
   * `updatedInput` to `permissions.respond`: that field carries the answer, and
   * an allow without it is exactly the bug this module exists to fix.
   */
  respond(response: { behavior: 'allow' | 'deny'; updatedInput?: unknown; message?: string }): void;
  /** Reveals the session's chat panel. */
  openChat(): void;
}

/**
 * Tracks notifications presented by this extension host. A daemon broadcasts
 * permission resolution to every VS Code window, so a choice that was queued
 * in this window can arrive after another window has already answered it.
 *
 * The public VS Code notification API has no close handle: showInformationMessage
 * returns only a Thenable for the selected item. This controller therefore
 * makes a resolved toast inert when its Thenable completes. Callers should
 * also avoid presenting toasts in unfocused windows, where VS Code queues them
 * until the user returns and cannot subsequently remove them.
 */
export class PermissionNotificationController {
  private readonly active = new Map<string, symbol>();

  present(request: PermissionNotificationRequest, deps: PermissionNotificationDeps): void {
    const key = permissionNotificationKey(request);
    // The daemon should publish a request once per connection, but do not
    // create a second toast if reconnect/replay ever delivers it twice.
    if (this.active.has(key)) return;
    const token = Symbol(key);
    this.active.set(key, token);
    void presentPermissionNotification(request, deps, () => this.active.get(key) === token)
      .finally(() => {
        // A dismissed toast has no daemon resolution event. Keep a newer
        // presentation for the same key intact if one was installed first.
        if (this.active.get(key) === token) this.active.delete(key);
      });
  }

  resolve(request: Pick<PermissionNotificationRequest, 'sessionId' | 'requestId'>): void {
    this.active.delete(permissionNotificationKey(request));
  }
}

function permissionNotificationKey(request: Pick<PermissionNotificationRequest, 'sessionId' | 'requestId'>): string {
  return `${request.sessionId}\u0000${request.requestId}`;
}

/**
 * Shows the toast for one permission request and carries out the choice.
 * Dismissing the toast does nothing: the request stays parked, so the chat
 * panel can still answer it until the runner's own timeout.
 */
export async function presentPermissionNotification(
  request: PermissionRequestSummary,
  deps: PermissionNotificationDeps,
  /** False when the daemon resolved this request while its toast was waiting. */
  isActive: () => boolean = () => true,
): Promise<void> {
  if (!isActive()) return;
  const plan = planPermissionNotification(request);
  const chosen = await deps.show(plan.message, ...plan.choices.map((choice) => choice.label));
  if (!isActive()) return;
  if (chosen === undefined) return;
  const action = plan.choices.find((choice) => choice.label === chosen)?.action;
  if (action === undefined) return;
  if (action.kind === 'openChat') {
    deps.openChat();
    return;
  }
  const response: { behavior: 'allow' | 'deny'; updatedInput?: unknown; message?: string } = {
    behavior: action.behavior,
  };
  if (action.updatedInput !== undefined) response.updatedInput = action.updatedInput;
  if (action.message !== undefined) response.message = action.message;
  deps.respond(response);
}

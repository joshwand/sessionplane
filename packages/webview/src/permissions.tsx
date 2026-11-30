// Permission request cards. Generic tools get an allow/deny card with the raw
// input; AskUserQuestion and ExitPlanMode get dedicated interactive cards that
// answer through the same canUseTool round trip (allow + updatedInput).

import { useState } from 'react';

import { BlockingCardFrame } from './BlockingCardFrame.js';

import {
  ASK_USER_QUESTION_ANSWER_SEPARATOR,
  ASK_USER_QUESTION_TOOL,
  askUserQuestionInput,
  parseAskUserQuestion,
  type AskUserQuestion,
} from '@sessionplane/protocol';

import { vscodeApi } from './bridge.js';
import { Markdown } from './markdown.js';

export interface PermissionRequestState {
  requestId: string;
  toolName: string;
  input: unknown;
}

/** Tools with dedicated cards. AskUserQuestion's name comes from the protocol. */
const EXIT_PLAN_MODE_TOOL = 'ExitPlanMode';

const PLAN_REJECTED_MESSAGE = 'User rejected the plan. Stay in plan mode and revise it based on their feedback.';
const QUESTION_DECLINED_MESSAGE = 'User declined to answer the question.';

/** Cap on the raw-input JSON preview in the generic card. */
const INPUT_PREVIEW_MAX_CHARS = 2000;

interface RespondExtras {
  updatedInput?: unknown;
  message?: string;
}

function respond(requestId: string, behavior: 'allow' | 'deny', extras?: RespondExtras): void {
  const message: {
    type: 'respondPermission';
    requestId: string;
    behavior: 'allow' | 'deny';
    updatedInput?: unknown;
    message?: string;
  } = { type: 'respondPermission', requestId, behavior };
  if (extras?.updatedInput !== undefined) message.updatedInput = extras.updatedInput;
  if (extras?.message !== undefined) message.message = extras.message;
  vscodeApi().postMessage(message);
}

export function PermissionCard({ request }: { request: PermissionRequestState }): JSX.Element {
  if (request.toolName === ASK_USER_QUESTION_TOOL) {
    const questions = parseQuestions(request.input);
    if (questions !== undefined) {
      return <AskUserQuestionCard request={request} questions={questions} />;
    }
  }
  if (request.toolName === EXIT_PLAN_MODE_TOOL) {
    const plan = (request.input as { plan?: unknown } | null)?.plan;
    if (typeof plan === 'string') {
      return <PlanApprovalCard request={request} plan={plan} />;
    }
  }
  return <GenericPermissionCard request={request} />;
}

function GenericPermissionCard({ request }: { request: PermissionRequestState }): JSX.Element {
  return (
    <BlockingCardFrame
      header={
        <>
          <span className="glyph">⚠</span> Agent wants to run <code>{request.toolName}</code>
        </>
      }
      actions={
        <>
          <button className="allow" onClick={() => respond(request.requestId, 'allow')}>
            Allow
          </button>
          <button className="deny" onClick={() => respond(request.requestId, 'deny')}>
            Deny
          </button>
        </>
      }
    >
      <pre className="permission-input">{safeStringify(request.input)}</pre>
    </BlockingCardFrame>
  );
}

/**
 * The wire shape and its parser live in @sessionplane/protocol: the extension's
 * notification path answers the same tool call, and one parser keeps the two
 * from drifting. Re-exported under the name this webview's callers already use.
 */
export const parseQuestions = parseAskUserQuestion;

function AskUserQuestionCard({
  request,
  questions,
}: {
  request: PermissionRequestState;
  questions: AskUserQuestion[];
}): JSX.Element {
  // Per-question selection state: chosen option labels, whether the free-text
  // "Other" entry is active, and its text.
  const [selections, setSelections] = useState<string[][]>(() => questions.map(() => []));
  const [otherActive, setOtherActive] = useState<boolean[]>(() => questions.map(() => false));
  const [otherText, setOtherText] = useState<string[]>(() => questions.map(() => ''));

  const chooseSingle = (qi: number, label: string): void => {
    setSelections((prev) => prev.map((s, i) => (i === qi ? [label] : s)));
    setOtherActive((prev) => prev.map((o, i) => (i === qi ? false : o)));
  };

  const toggleMulti = (qi: number, label: string): void => {
    setSelections((prev) =>
      prev.map((s, i) =>
        i === qi ? (s.includes(label) ? s.filter((l) => l !== label) : [...s, label]) : s,
      ),
    );
  };

  const chooseOther = (qi: number, active: boolean): void => {
    setOtherActive((prev) => prev.map((o, i) => (i === qi ? active : o)));
    if (active && !questions[qi]?.multiSelect) {
      setSelections((prev) => prev.map((s, i) => (i === qi ? [] : s)));
    }
  };

  const editOtherText = (qi: number, text: string): void => {
    setOtherText((prev) => prev.map((t, i) => (i === qi ? text : t)));
    if (text.length > 0) chooseOther(qi, true);
  };

  const answerFor = (qi: number): string => {
    const question = questions[qi];
    if (question === undefined) return '';
    const parts = [...(selections[qi] ?? [])];
    const free = (otherText[qi] ?? '').trim();
    if (otherActive[qi] === true && free.length > 0) {
      if (question.multiSelect) parts.push(free);
      else return free;
    }
    return parts.join(ASK_USER_QUESTION_ANSWER_SEPARATOR);
  };

  const complete = questions.every((_, qi) => answerFor(qi).length > 0);
  // Multi-question cards scroll; a disabled Submit alone does not say which
  // of several questions still needs an answer, so name them.
  const unanswered = questions
    .map((question, qi) => ({ question, qi }))
    .filter(({ qi }) => answerFor(qi).length === 0)
    .map(({ question, qi }) => (question.header.length > 0 ? question.header : `question ${qi + 1}`));

  const submit = (): void => {
    respond(request.requestId, 'allow', {
      updatedInput: askUserQuestionInput(
        request.input,
        questions,
        questions.map((_, qi) => answerFor(qi)),
      ),
    });
  };

  return (
    <BlockingCardFrame
      className="ask-card"
      header={
        <>
          <span className="glyph">?</span> Agent has a question
        </>
      }
      actions={
        <>
          <button className="allow" disabled={!complete} onClick={submit}>
            Submit
          </button>
          <button
            className="deny"
            onClick={() => respond(request.requestId, 'deny', { message: QUESTION_DECLINED_MESSAGE })}
          >
            Cancel
          </button>
        </>
      }
    >
      {questions.map((question, qi) => (
        <div key={qi} className="ask-question">
          <div className="ask-question-title">
            {question.header.length > 0 && <span className="ask-chip">{question.header}</span>}
            <span className="ask-question-text">{question.question}</span>
          </div>
          {question.options.map((option) => {
            const checked = (selections[qi] ?? []).includes(option.label);
            return (
              <label key={option.label} className="ask-option">
                <input
                  type={question.multiSelect ? 'checkbox' : 'radio'}
                  name={`ask-${request.requestId}-${qi}`}
                  checked={checked}
                  onChange={() =>
                    question.multiSelect
                      ? toggleMulti(qi, option.label)
                      : chooseSingle(qi, option.label)
                  }
                />
                <span className="ask-option-text">
                  <span className="ask-option-label">{option.label}</span>
                  {option.description !== undefined && option.description.length > 0 && (
                    <span className="ask-option-description">{option.description}</span>
                  )}
                </span>
              </label>
            );
          })}
          <label className="ask-option ask-other">
            <input
              type={question.multiSelect ? 'checkbox' : 'radio'}
              name={`ask-${request.requestId}-${qi}`}
              checked={otherActive[qi] === true}
              onChange={(e) => chooseOther(qi, e.target.checked || !question.multiSelect)}
            />
            <span className="ask-option-text">
              <span className="ask-option-label">Other</span>
              <input
                type="text"
                className="ask-other-input"
                placeholder="Type your own answer"
                value={otherText[qi] ?? ''}
                onChange={(e) => editOtherText(qi, e.target.value)}
              />
            </span>
          </label>
        </div>
      ))}
      {!complete && (
        <div className="ask-unanswered-hint">
          Still needs an answer: {unanswered.join(', ')}
        </div>
      )}
    </BlockingCardFrame>
  );
}

function PlanApprovalCard({
  request,
  plan,
}: {
  request: PermissionRequestState;
  plan: string;
}): JSX.Element {
  return (
    <BlockingCardFrame
      className="plan-card"
      header={
        <>
          <span className="glyph">☰</span> Agent proposes a plan
        </>
      }
      actions={
        <>
          <button className="allow" onClick={() => respond(request.requestId, 'allow')}>
            Approve
          </button>
          <button
            className="deny"
            onClick={() => respond(request.requestId, 'deny', { message: PLAN_REJECTED_MESSAGE })}
          >
            Reject
          </button>
        </>
      }
    >
      <div className="plan-body">
        <Markdown text={plan} />
      </div>
    </BlockingCardFrame>
  );
}

function safeStringify(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2) ?? '';
    return text.length > INPUT_PREVIEW_MAX_CHARS ? `${text.slice(0, INPUT_PREVIEW_MAX_CHARS)}…` : text;
  } catch {
    return String(value);
  }
}

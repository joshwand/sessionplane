// The AskUserQuestion tool's wire shape. The SDK routes this tool through the
// same canUseTool round trip as any other permission request, but allow/deny is
// the wrong vocabulary for it: an answer travels back as `allow` whose
// updatedInput carries an `answers` map from question text to the chosen option
// label (multi-select answers joined by ANSWER_SEPARATOR, per sdk-tools.d.ts).
// Allowing the call without that map runs the tool with no answer at all, which
// the agent reads as the user declining to choose.
//
// The shapes live here rather than in a client because more than one client has
// to build the same `answers` map: the chat webview's question card and the
// extension's notification both answer through canUseTool.

/** Tool name the SDK uses for the interactive question tool. */
export const ASK_USER_QUESTION_TOOL = 'AskUserQuestion';

/** Separator the SDK expects between the labels of a multi-select answer. */
export const ASK_USER_QUESTION_ANSWER_SEPARATOR = ', ';

/** One selectable answer. `description` is the longer gloss under the label. */
export interface AskUserQuestionOption {
  label: string;
  description?: string;
}

export interface AskUserQuestion {
  question: string;
  /** Short chip the CLI shows beside the question; '' when the tool omitted it. */
  header: string;
  options: AskUserQuestionOption[];
  multiSelect: boolean;
}

/**
 * Validates an AskUserQuestion tool input off the wire. Returns undefined for
 * anything that does not match the shape, so a caller can fall back rather than
 * render a half-parsed question.
 */
export function parseAskUserQuestion(input: unknown): AskUserQuestion[] | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const raw = (input as { questions?: unknown }).questions;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const questions: AskUserQuestion[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const q = entry as Record<string, unknown>;
    if (typeof q['question'] !== 'string' || !Array.isArray(q['options'])) return undefined;
    const options: AskUserQuestionOption[] = [];
    for (const rawOption of q['options']) {
      if (typeof rawOption !== 'object' || rawOption === null) return undefined;
      const o = rawOption as Record<string, unknown>;
      if (typeof o['label'] !== 'string') return undefined;
      const option: AskUserQuestionOption = { label: o['label'] };
      if (typeof o['description'] === 'string') option.description = o['description'];
      options.push(option);
    }
    questions.push({
      question: q['question'],
      header: typeof q['header'] === 'string' ? q['header'] : '',
      options,
      multiSelect: q['multiSelect'] === true,
    });
  }
  return questions;
}

/**
 * The updatedInput that answers a question set: the original input with an
 * `answers` map added. Callers pass one answer string per question, in the same
 * order the questions arrived.
 */
export function askUserQuestionInput(
  input: unknown,
  questions: AskUserQuestion[],
  answers: string[],
): Record<string, unknown> {
  const base = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const map: Record<string, string> = {};
  questions.forEach((question, index) => {
    map[question.question] = answers[index] ?? '';
  });
  return { ...base, answers: map };
}

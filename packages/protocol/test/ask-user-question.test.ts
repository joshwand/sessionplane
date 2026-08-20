import { describe, expect, it } from 'vitest';

import { askUserQuestionInput, parseAskUserQuestion } from '../src/ask-user-question.js';

const input = {
  questions: [
    {
      question: 'How do you want to manage the certificate?',
      header: 'Cert approach',
      multiSelect: false,
      options: [
        { label: 'CDK-managed', description: 'CDK creates the cert' },
        { label: 'Pre-created cert' },
      ],
    },
  ],
};

describe('parseAskUserQuestion', () => {
  it('reads the shape the SDK sends', () => {
    expect(parseAskUserQuestion(input)).toEqual([
      {
        question: 'How do you want to manage the certificate?',
        header: 'Cert approach',
        multiSelect: false,
        options: [
          { label: 'CDK-managed', description: 'CDK creates the cert' },
          { label: 'Pre-created cert' },
        ],
      },
    ]);
  });

  it('defaults a missing header and multiSelect', () => {
    const parsed = parseAskUserQuestion({
      questions: [{ question: 'q', options: [{ label: 'a' }] }],
    });
    expect(parsed?.[0]?.header).toBe('');
    expect(parsed?.[0]?.multiSelect).toBe(false);
  });

  it('rejects anything that is not a question list', () => {
    expect(parseAskUserQuestion(undefined)).toBeUndefined();
    expect(parseAskUserQuestion(null)).toBeUndefined();
    expect(parseAskUserQuestion({})).toBeUndefined();
    expect(parseAskUserQuestion({ questions: [] })).toBeUndefined();
    expect(parseAskUserQuestion({ questions: 'nope' })).toBeUndefined();
    expect(parseAskUserQuestion({ questions: [{ question: 'q' }] })).toBeUndefined();
    expect(parseAskUserQuestion({ questions: [{ options: [{ label: 'a' }] }] })).toBeUndefined();
    expect(parseAskUserQuestion({ questions: [{ question: 'q', options: [{}] }] })).toBeUndefined();
  });
});

describe('askUserQuestionInput', () => {
  it('adds an answers map keyed by question text, keeping the original input', () => {
    const questions = parseAskUserQuestion(input) ?? [];
    expect(askUserQuestionInput(input, questions, ['CDK-managed'])).toEqual({
      questions: input.questions,
      answers: { 'How do you want to manage the certificate?': 'CDK-managed' },
    });
  });

  it('fills an empty answer for a question the caller left out', () => {
    const questions = parseAskUserQuestion(input) ?? [];
    expect(askUserQuestionInput(undefined, questions, [])).toEqual({
      answers: { 'How do you want to manage the certificate?': '' },
    });
  });
});

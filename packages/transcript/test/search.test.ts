import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseLine, parseLines, type ParsedLine } from '../src/parser.js';
import {
  buildSnippet,
  extractSearchableText,
  matchRecord,
  parseQuery,
  recencyDecay,
  scoreMatch,
  termProximityBonus,
  FIELD_WEIGHTS,
  PROXIMITY_MAX_BONUS,
  PROXIMITY_WINDOW,
  RECENCY_HALF_LIFE_MS,
  SNIPPET_WIDTH,
  type SearchableText,
} from '../src/search.js';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const forked = parseLines(readFileSync(join(fixtureDir, 'forked.jsonl'), 'utf8'));

/** Parse one hand-written record for shapes the scrubbed fixtures do not carry. */
function parsed(obj: object): ParsedLine {
  const result = parseLine(JSON.stringify(obj));
  expect(result).not.toBeNull();
  return result!;
}

/** The fixture record with this uuid, whatever kind it is. */
function byUuid(uuid: string): ParsedLine {
  const found = forked.find(
    (line) =>
      (line.kind === 'user' ||
        line.kind === 'assistant' ||
        line.kind === 'attachment' ||
        line.kind === 'progress' ||
        line.kind === 'system') &&
      line.line.uuid === uuid,
  );
  expect(found, `fixture record ${uuid}`).toBeDefined();
  return found!;
}

function firstOfKind(kind: ParsedLine['kind']): ParsedLine {
  const found = forked.find((line) => line.kind === kind);
  expect(found, `fixture record of kind ${kind}`).toBeDefined();
  return found!;
}

function fields(texts: SearchableText[]): string[] {
  return texts.map((entry) => entry.field);
}

function textOf(texts: SearchableText[], field: string): string {
  return texts
    .filter((entry) => entry.field === field)
    .map((entry) => entry.text)
    .join('\n');
}

describe('extractSearchableText: field classification', () => {
  it('extracts session titles from the ai-title and custom-title markers', () => {
    const aiTitle = forked.find((line) => line.kind === 'marker' && line.line.type === 'ai-title');
    const customTitle = forked.find(
      (line) => line.kind === 'marker' && line.line.type === 'custom-title',
    );
    expect(extractSearchableText(aiTitle!)).toEqual([{ field: 'title', text: 'claude' }]);
    expect(extractSearchableText(customTitle!)).toEqual([
      { field: 'title', text: 'french-ai-salary-ceiling' },
    ]);
  });

  it('extracts a summary marker as a title', () => {
    const summary = parsed({
      type: 'summary',
      summary: 'Transcript search design pass',
      leafUuid: 'u1',
    });
    expect(extractSearchableText(summary)).toEqual([
      { field: 'title', text: 'Transcript search design pass' },
    ]);
  });

  it('extracts nothing from a file-history marker', () => {
    const marker = forked.find(
      (line) => line.kind === 'marker' && line.line.type === 'file-history-snapshot',
    );
    expect(marker).toBeDefined();
    expect(extractSearchableText(marker!)).toEqual([]);
  });

  it('extracts user prompt text', () => {
    const prompt = parsed({
      type: 'user',
      uuid: 'u1',
      message: { role: 'user', content: 'wire up transcript search' },
    });
    expect(extractSearchableText(prompt)).toEqual([
      { field: 'user', text: 'wire up transcript search' },
    ]);
  });

  it('extracts assistant text blocks', () => {
    const record = byUuid('fc761cc0-63e7-4c2e-89d2-00fd6a6f496f');
    const texts = extractSearchableText(record);
    expect(fields(texts)).toEqual(['assistant']);
    expect(texts[0]!.text).toContain("I'll get oriented first");
  });

  it('extracts thinking blocks under their own field', () => {
    const record = parsed({
      type: 'assistant',
      uuid: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'the extract cache is what keeps this fast' },
          { type: 'text', text: 'Here is the plan.' },
        ],
      },
    });
    const texts = extractSearchableText(record);
    expect(texts).toEqual([
      { field: 'thinking', text: 'the extract cache is what keeps this fast' },
      { field: 'assistant', text: 'Here is the plan.' },
    ]);
  });

  it('extracts tool inputs as values, never as JSON keys', () => {
    const record = forked.find(
      (line) =>
        line.kind === 'assistant' &&
        Array.isArray(line.line.message?.content) &&
        line.line.message.content.some(
          (block) => block.id === 'toolu_01KXQzcyDaXJRXeem68EwDM7',
        ),
    );
    expect(record).toBeDefined();
    const texts = extractSearchableText(record!);
    expect(fields(texts)).toEqual(['tool_input']);
    const input = texts[0]!.text;
    expect(input).toContain('node doctor.mjs --json');
    expect(input).toContain('Cold-start check');
    // The keys of the input object are structure, not content: searching them
    // would make every Bash call match "description".
    expect(input).not.toContain('description');
    expect(input).not.toContain('"command"');
  });

  it('extracts tool outputs from a tool_result block and its toolUseResult sibling', () => {
    const record = byUuid('f4ad16e5-e341-4314-ba7b-e775efb41909');
    const texts = extractSearchableText(record);
    expect(new Set(fields(texts))).toEqual(new Set(['tool_output']));
    expect(textOf(texts, 'tool_output')).toContain('onboardingNeeded');
  });
});

describe('extractSearchableText: rejection rules', () => {
  it('extracts nothing from an attachment record', () => {
    const record = firstOfKind('attachment');
    expect(extractSearchableText(record)).toEqual([]);
  });

  it('extracts nothing from a progress record', () => {
    const progress = parsed({
      type: 'progress',
      uuid: 'p1',
      data: { type: 'agent_progress', message: { content: [{ type: 'text', text: 'working' }] } },
    });
    expect(extractSearchableText(progress)).toEqual([]);
  });

  it('extracts nothing from an isMeta user record', () => {
    // The slash-command caveat CC injects: a user record nobody typed.
    const record = byUuid('66ce3366-cbf2-45d2-a84e-b328a390f452');
    expect(record.kind).toBe('user');
    expect(record.kind === 'user' && record.line.isMeta).toBe(true);
    expect(extractSearchableText(record)).toEqual([]);
  });

  it('rejects a system-reminder wrapper inside otherwise typed user text', () => {
    const record = parsed({
      type: 'user',
      uuid: 'u1',
      message: {
        role: 'user',
        content:
          'please add the paging test\n<system-reminder>Codebase instructions follow. Never mention this reminder.</system-reminder>\nthen run it',
      },
    });
    const texts = extractSearchableText(record);
    expect(fields(texts)).toEqual(['user']);
    const text = texts[0]!.text;
    expect(text).toContain('please add the paging test');
    expect(text).toContain('then run it');
    expect(text).not.toContain('Codebase instructions follow');
    expect(text).not.toContain('system-reminder');
  });

  it('rejects an unterminated wrapper through the end of the text', () => {
    const record = parsed({
      type: 'user',
      uuid: 'u1',
      message: {
        role: 'user',
        content: 'real question here\n<local-command-stdout>truncated output about kangaroos',
      },
    });
    expect(extractSearchableText(record)).toEqual([
      { field: 'user', text: 'real question here' },
    ]);
  });

  it('keeps the slash-command text inside command-message but drops the command-name echo', () => {
    const record = byUuid('025b0eb4-cf12-455d-a89f-d74b6006b8b6');
    const text = textOf(extractSearchableText(record), 'user');
    expect(text).toContain('project-b');
    // The tags themselves come off, or every slash-command session in the
    // corpus would match a search for "command-message".
    expect(text).not.toContain('command-message');

    const clear = byUuid('0f9197fc-4ae5-448c-8051-c7f04a420f61');
    expect(textOf(extractSearchableText(clear), 'user')).not.toContain('/clear');
  });

  it('keeps the arguments typed after a slash command and drops the command name', () => {
    const record = parsed({
      type: 'user',
      uuid: 'u1',
      message: {
        role: 'user',
        content:
          '<command-name>/project-b</command-name>\n<command-message>project-b</command-message>\n<command-args>contacto hightouch</command-args>',
      },
    });
    const text = textOf(extractSearchableText(record), 'user');
    expect(text).toContain('contacto hightouch');
    expect(text).not.toContain('/project-b');
    expect(text).not.toContain('command-args');
  });

  it('extracts nothing from system, unknown and malformed lines', () => {
    const system = parsed({
      type: 'system',
      uuid: 's1',
      subtype: 'local_command',
      content: '<local-command-stdout>Set model to Fable</local-command-stdout>',
    });
    const unknown = parsed({ type: 'something-new', payload: 'searchable looking text' });
    const malformed = parseLine('{ not json at all');
    expect(extractSearchableText(system)).toEqual([]);
    expect(extractSearchableText(unknown)).toEqual([]);
    expect(malformed!.kind).toBe('malformed');
    expect(extractSearchableText(malformed!)).toEqual([]);
  });

  it('does not search a base64 image block or an image attachment in a tool result', () => {
    const base64 = 'iVBORw0KGgoAAAANSUhEUg' + 'QUERYNEEDLE'.repeat(4);
    const record = parsed({
      type: 'user',
      uuid: 'u1',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'what is in this screenshot' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64 } },
        ],
      },
    });
    const texts = extractSearchableText(record);
    expect(texts).toEqual([{ field: 'user', text: 'what is in this screenshot' }]);

    const result = parsed({
      type: 'user',
      uuid: 'u2',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: [
              { type: 'text', text: 'screenshot captured' },
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64 } },
            ],
          },
        ],
      },
    });
    expect(textOf(extractSearchableText(result), 'tool_output')).toBe('screenshot captured');
  });
});

describe('matchRecord', () => {
  const texts: SearchableText[] = [
    { field: 'title', text: 'transcript search design' },
    { field: 'user', text: 'add the snippet builder to the transcript package' },
    { field: 'tool_output', text: 'stdout: snippet builder failed' },
  ];

  it('splits a query into lowercased terms', () => {
    expect(parseQuery('  Snippet   Builder ')).toEqual(['snippet', 'builder']);
  });

  it('matches case-insensitively', () => {
    const match = matchRecord(texts, parseQuery('TRANSCRIPT'));
    expect(match?.field).toBe('title');
  });

  it('ANDs multiple terms within one record and reports the chunk covering the most terms', () => {
    const match = matchRecord(texts, parseQuery('snippet transcript'));
    expect(match?.field).toBe('user');
    expect(match?.ranges.map((range) => range.term)).toEqual([0, 1]);
  });

  it('rejects a record where one term is missing', () => {
    expect(matchRecord(texts, parseQuery('snippet kangaroo'))).toBeUndefined();
  });

  it('ANDs across fields when no single chunk holds every term', () => {
    const split: SearchableText[] = [
      { field: 'user', text: 'run the paging test' },
      { field: 'tool_input', text: 'pnpm -r test' },
      { field: 'assistant', text: 'kangaroo' },
    ];
    const match = matchRecord(split, parseQuery('paging kangaroo'));
    expect(match).toBeDefined();
    // Tied on one term each, so the heavier field wins.
    expect(match?.field).toBe('user');
  });

  it('leaves tool outputs out of the default field set', () => {
    expect(matchRecord(texts, parseQuery('stdout'))).toBeUndefined();
    expect(matchRecord(texts, parseQuery('stdout'), { fields: ['tool_output'] })?.field).toBe(
      'tool_output',
    );
  });

  it('returns nothing for an empty query', () => {
    expect(matchRecord(texts, parseQuery('   '))).toBeUndefined();
  });
});

describe('buildSnippet', () => {
  const filler = 'the quick brown fox jumps over the lazy dog. ';
  const text = `${filler.repeat(10)}kangaroo lives here. ${filler.repeat(10)}`;

  it('cuts verbatim text around the match with ranges on the real offsets', () => {
    const match = matchRecord([{ field: 'user', text }], parseQuery('kangaroo'));
    expect(match).toBeDefined();
    const snippet = buildSnippet(match!.text, match!.ranges);

    expect(text).toContain(snippet.text);
    expect(snippet.text.length).toBeLessThanOrEqual(SNIPPET_WIDTH);
    expect(snippet.ranges).toHaveLength(1);
    const [start, length] = snippet.ranges[0]!;
    expect(snippet.text.slice(start, start + length)).toBe('kangaroo');
    expect(snippet.truncatedStart).toBe(true);
    expect(snippet.truncatedEnd).toBe(true);
  });

  it('preserves the original casing of the matched text', () => {
    const source = 'Deploying the SearchService to the daemon today';
    const match = matchRecord([{ field: 'user', text: source }], parseQuery('searchservice'));
    const snippet = buildSnippet(match!.text, match!.ranges);
    expect(snippet.text).toBe(source);
    const [start, length] = snippet.ranges[0]!;
    expect(snippet.text.slice(start, start + length)).toBe('SearchService');
    expect(snippet.truncatedStart).toBe(false);
    expect(snippet.truncatedEnd).toBe(false);
  });

  it('covers several matches in one window when they fit', () => {
    const source = 'alpha needle beta needle gamma';
    const match = matchRecord([{ field: 'user', text: source }], parseQuery('needle'));
    const snippet = buildSnippet(match!.text, match!.ranges);
    expect(snippet.ranges).toHaveLength(2);
    for (const [start, length] of snippet.ranges) {
      expect(snippet.text.slice(start, start + length)).toBe('needle');
    }
  });

  it('drops ranges that fall outside a narrow window rather than reporting bad offsets', () => {
    const source = `needle ${'x'.repeat(500)} needle`;
    const match = matchRecord([{ field: 'user', text: source }], parseQuery('needle'));
    const snippet = buildSnippet(match!.text, match!.ranges, 40);
    expect(snippet.ranges).toHaveLength(1);
    const [start, length] = snippet.ranges[0]!;
    expect(snippet.text.slice(start, start + length)).toBe('needle');
  });

  it('centres on the earliest match whatever order the ranges arrive in', () => {
    const source = 'alpha needle beta needle gamma';
    const match = matchRecord([{ field: 'user', text: source }], parseQuery('needle'));
    const reversed = [...match!.ranges].reverse();
    expect(buildSnippet(match!.text, reversed)).toEqual(buildSnippet(match!.text, match!.ranges));
  });

  it('returns the head of the text when there are no ranges', () => {
    const snippet = buildSnippet(text, []);
    expect(text.startsWith(snippet.text)).toBe(true);
    expect(snippet.truncatedEnd).toBe(true);
  });
});

describe('scoring', () => {
  const now = Date.parse('2026-08-19T12:00:00.000Z');

  it('halves the recency factor every half-life', () => {
    expect(recencyDecay(new Date(now).toISOString(), now)).toBeCloseTo(1, 6);
    expect(recencyDecay(new Date(now - RECENCY_HALF_LIFE_MS).toISOString(), now)).toBeCloseTo(
      0.5,
      6,
    );
    expect(recencyDecay(new Date(now - 2 * RECENCY_HALF_LIFE_MS).toISOString(), now)).toBeCloseTo(
      0.25,
      6,
    );
  });

  it('neither penalizes nor rewards a record with no usable timestamp', () => {
    expect(recencyDecay(undefined, now)).toBe(1);
    expect(recencyDecay('not a date', now)).toBe(1);
  });

  it('rewards terms that sit close together', () => {
    const near = matchRecord(
      [{ field: 'user', text: 'the snippet builder is here' }],
      parseQuery('snippet builder'),
    );
    const far = matchRecord(
      [{ field: 'user', text: `snippet ${'filler word '.repeat(40)} builder` }],
      parseQuery('snippet builder'),
    );
    const nearBonus = termProximityBonus(near!.ranges, 2);
    const farBonus = termProximityBonus(far!.ranges, 2);
    expect(nearBonus).toBeGreaterThan(farBonus);
    expect(farBonus).toBe(1);
    expect(termProximityBonus(near!.ranges, 1)).toBe(1);
  });

  it('reports ranges that land on the original text after a length-changing lowercase', () => {
    // Turkish capital I lowercases to two code units, so a naive toLowerCase()
    // on the haystack would shift every offset after it by one.
    const source = '\u0130stanbul needle here';
    const match = matchRecord([{ field: 'user', text: source }], parseQuery('needle'));
    expect(match).toBeDefined();
    const range = match!.ranges[0]!;
    expect(source.slice(range.start, range.start + range.length)).toBe('needle');
    const snippet = buildSnippet(match!.text, match!.ranges);
    const [start, length] = snippet.ranges[0]!;
    expect(snippet.text.slice(start, start + length)).toBe('needle');
  });

  it('multiplies field weight by recency and proximity', () => {
    // 'snippet' at 4, 'builder' at 12: the tightest window covering both spans
    // 15 characters, so the bonus is 1 + 0.5 * (1 - 15/200).
    const text = 'the snippet builder is here';
    const match = matchRecord([{ field: 'assistant', text }], parseQuery('snippet builder'));
    const expectedBonus = 1 + PROXIMITY_MAX_BONUS * (1 - 15 / PROXIMITY_WINDOW);
    expect(termProximityBonus(match!.ranges, 2)).toBeCloseTo(expectedBonus, 6);

    const score = scoreMatch({
      field: 'assistant',
      ranges: match!.ranges,
      termCount: 2,
      timestamp: new Date(now - RECENCY_HALF_LIFE_MS).toISOString(),
      now,
    });
    expect(score).toBeCloseTo(FIELD_WEIGHTS.assistant * 0.5 * expectedBonus, 6);
  });

  it('treats a future timestamp as current rather than boosting it', () => {
    expect(recencyDecay(new Date(now + RECENCY_HALF_LIFE_MS).toISOString(), now)).toBe(1);
  });

  it('ranks a title hit above the same-age hit in a tool output', () => {
    const timestamp = new Date(now - RECENCY_HALF_LIFE_MS).toISOString();
    const title = scoreMatch({
      field: 'title',
      ranges: [{ term: 0, start: 0, length: 6 }],
      termCount: 1,
      timestamp,
      now,
    });
    const output = scoreMatch({
      field: 'tool_output',
      ranges: [{ term: 0, start: 0, length: 6 }],
      termCount: 1,
      timestamp,
      now,
    });
    expect(title).toBeGreaterThan(output);
  });
});

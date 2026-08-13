// Per-item renderers. Everything collapsible is a <details>, styled natively,
// keyboard-accessible for free.

import { useMemo, useState } from 'react';

import type { ChatItem, ToolResultView } from '@vsagent/protocol';

import { Markdown } from './markdown.js';
import { vscodeApi } from './bridge.js';
import {
  DiffCard,
  TestResultCard,
  diffStatText,
  diffTotals,
  testBadgeText,
  type OutputSegment,
} from './ResultCards.js';
import { parseExitCode, parseTestOutput, testRunFailed } from './test-output.js';

export { DiffView } from './ResultCards.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FORK_TOOLTIP =
  'Fork from here — everything up to and including this message is kept in the new session';

/**
 * The transcript uuid a fork can branch at, for the turn-boundary items only.
 * Tool cards are keyed by toolUseId and a fork mid-turn would strand a
 * tool_use without its result, so they get no fork affordance.
 */
export function forkUuidFor(item: ChatItem): string | undefined {
  if (item.kind !== 'user' && item.kind !== 'assistant-text') return undefined;
  // Assistant items carry one id per content block: <uuid>:<blockIndex>.
  const uuid = item.id.split(':')[0] ?? '';
  return UUID_PATTERN.test(uuid) ? uuid : undefined;
}

function ForkFromHere({
  item,
  nested,
}: {
  item: ChatItem;
  nested?: boolean | undefined;
}): JSX.Element | null {
  // One in-flight fork at a time: the button disarms on click and stays that
  // way until the host replies (success replaces the view; failure banners).
  const [disabled, setDisabled] = useState(false);
  // Items nested under a subagent card come from sidecar transcripts; their
  // uuids are not in the main transcript, so there is nothing to fork at.
  if (nested === true) return null;
  const uuid = forkUuidFor(item);
  if (uuid === undefined) return null;
  return (
    <button
      type="button"
      className="fork-from"
      title={FORK_TOOLTIP}
      disabled={disabled}
      onClick={() => {
        setDisabled(true);
        vscodeApi().postMessage({ type: 'forkFrom', atUuid: uuid });
      }}
    >
      fork from here
    </button>
  );
}

export function ChatItemView({
  item,
  nested,
}: {
  item: ChatItem;
  /** True for items rendered inside a subagent card. */
  nested?: boolean;
}): JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="item user">
          <div className="bubble user-bubble">
            <Markdown text={item.text} />
          </div>
          <ForkFromHere item={item} nested={nested} />
        </div>
      );
    case 'assistant-text':
      return (
        <div className="item assistant">
          <Markdown text={item.text} />
          <ForkFromHere item={item} nested={nested} />
        </div>
      );
    case 'thinking':
      return (
        <details className="item thinking">
          <summary>
            <span className="glyph">✳</span> {firstLine(item.text)}
          </summary>
          <div className="thinking-body">{item.text}</div>
        </details>
      );
    case 'tool':
      return <ToolView item={item} />;
    case 'subagent':
      return <SubagentView item={item} />;
    case 'compaction':
      return (
        <details className="item compaction">
          <summary>— context compacted —</summary>
          <div className="thinking-body">{item.summary}</div>
        </details>
      );
    case 'system':
      return (
        <details className="item system">
          <summary>{item.subtype ?? 'system'}</summary>
          <pre>{item.text}</pre>
        </details>
      );
    case 'permission-request':
      return (
        <div className="item permission">
          <span className="glyph">⚠</span> Permission requested: <code>{item.toolName}</code>
        </div>
      );
    default:
      return null;
  }
}

function statusGlyph(status: 'pending' | 'ok' | 'error'): string {
  return status === 'pending' ? '◌' : status === 'ok' ? '●' : '✕';
}

function primaryArg(name: string, input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const obj = input as Record<string, unknown>;
  const candidates: Record<string, string[]> = {
    Bash: ['command'],
    Read: ['file_path'],
    Write: ['file_path'],
    Edit: ['file_path'],
    Glob: ['pattern'],
    Grep: ['pattern'],
    WebFetch: ['url'],
    WebSearch: ['query'],
    Task: ['description'],
    Agent: ['description'],
    Skill: ['skill'],
  };
  for (const key of candidates[name] ?? ['file_path', 'command', 'pattern', 'description', 'query']) {
    const value = obj[key];
    if (typeof value === 'string') return value;
  }
  return '';
}

/**
 * Everything the tool printed, in the order the reducer recorded it. The error
 * path carries its output in `text` (opening with the CLI's "Exit code N"
 * line) while a successful run splits it across stdout and stderr, and a test
 * runner writes its summary to either stream, so all three are read.
 */
export function toolOutputSegments(result: ToolResultView | undefined): OutputSegment[] {
  if (result === undefined) return [];
  const segments: OutputSegment[] = [];
  if (result.stdout !== undefined && result.stdout.length > 0) {
    segments.push({ stream: 'stdout', text: result.stdout });
  }
  if (result.stderr !== undefined && result.stderr.length > 0) {
    segments.push({ stream: 'stderr', text: result.stderr });
  }
  // The error path's `text` is whatever the CLI captured, not a second stream.
  if (result.text !== undefined && result.text.length > 0) {
    segments.push({ stream: 'stdout', text: result.text });
  }
  return segments;
}

/** The same output as one string, which is what the parser reads. */
export function toolOutputText(result: ToolResultView | undefined): string {
  return toolOutputSegments(result)
    .map((segment) => segment.text)
    .join('\n');
}

function ToolView({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): JSX.Element {
  const arg = primaryArg(item.name, item.input);
  const filePath = item.file?.filePath;
  const patch = item.file?.structuredPatch;
  const hasDiff = patch !== undefined && patch.length > 0;
  // Only Bash output is offered to the test parser: the other tools have their
  // own shapes and nothing to gain from being read as a test run.
  const output = item.name === 'Bash' ? toolOutputText(item.result) : '';
  // Scanning the output is cheap but not free, and a virtualized row re-renders
  // on every scroll tick it stays mounted for.
  const exitCodeText = item.result?.text;
  const testOutcome = useMemo(
    () => (output.length > 0 ? parseTestOutput(output, parseExitCode(exitCodeText)) : undefined),
    [output, exitCodeText],
  );
  const testFailed = testOutcome !== undefined && testRunFailed(testOutcome);
  return (
    <details className={`item tool tool-${item.status}`}>
      <summary>
        <span className={`glyph status-${item.status}`}>{statusGlyph(item.status)}</span>
        <span className="tool-name">{item.name}</span>
        {arg.length > 0 && <span className="tool-arg">{truncateMiddle(arg, 90)}</span>}
        {hasDiff && <span className="summary-badge diff-stat">{diffStatText(diffTotals(patch))}</span>}
        {testOutcome !== undefined && (
          // The badge exists so the fold's verdict is legible closed, so it
          // carries the pass/fail colour and, on a failure, the glyph — colour
          // alone would say nothing to a reader who cannot separate the two.
          <span
            className={`summary-badge test-badge ${testFailed ? 'test-failed' : 'test-passed'}`}
          >
            {testFailed && <span className="test-badge-glyph">✕</span>}
            {testBadgeText(testOutcome)}
          </span>
        )}
      </summary>
      <div className="tool-body">
        {renderInput(item)}
        {hasDiff && (
          <DiffCard
            filePath={filePath}
            hunks={patch}
            toolUseId={item.id}
            timestamp={item.timestamp}
          />
        )}
        {filePath !== undefined && !hasDiff && (
          <div className="file-link-row">
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                vscodeApi().postMessage({ type: 'openFile', path: filePath });
              }}
            >
              {filePath}
            </a>
          </div>
        )}
        {testOutcome !== undefined ? (
          <TestResultCard outcome={testOutcome} segments={toolOutputSegments(item.result)} />
        ) : (
          <>
            {item.result?.stdout !== undefined && (
              <pre className="stdout">{item.result.stdout}</pre>
            )}
            {item.result?.stderr !== undefined && (
              <pre className="stderr">{item.result.stderr}</pre>
            )}
            {item.result?.text !== undefined && <pre className="stdout">{item.result.text}</pre>}
          </>
        )}
        {item.result?.persistedOutputPath !== undefined && (
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              vscodeApi().postMessage({ type: 'openFile', path: item.result!.persistedOutputPath! });
            }}
          >
            open full output
          </a>
        )}
      </div>
    </details>
  );
}

function renderInput(item: Extract<ChatItem, { kind: 'tool' }>): JSX.Element | null {
  if (item.name === 'Bash') {
    const command = (item.input as { command?: string } | null)?.command;
    if (typeof command === 'string') return <pre className="command">$ {command}</pre>;
  }
  if (item.name === 'Edit' || item.name === 'Write' || item.name === 'Read') {
    return null; // the file link + diff say it all
  }
  const json = safeStringify(item.input);
  if (json === '{}' || json.length === 0) return null;
  return <pre className="tool-input">{json}</pre>;
}

function SubagentView({ item }: { item: Extract<ChatItem, { kind: 'subagent' }> }): JSX.Element {
  return (
    <details className={`item subagent subagent-${item.status}`}>
      <summary>
        <span className={`glyph status-${item.status}`}>{statusGlyph(item.status)}</span>
        <span className="tool-name">{item.agentType}</span>
        <span className="tool-arg">{item.description}</span>
        {item.model !== undefined && <span className="model-tag">{item.model}</span>}
      </summary>
      <div className="subagent-body">
        {item.items.map((child) => (
          <ChatItemView key={child.id} item={child} nested />
        ))}
      </div>
    </details>
  );
}

function firstLine(text: string): string {
  return truncateMiddle(text.split('\n', 1)[0] ?? '', 100);
}

function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 20)} … ${text.slice(-15)}`;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}

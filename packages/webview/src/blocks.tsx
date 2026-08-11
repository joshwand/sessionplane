// Per-item renderers. Everything collapsible is a <details>, styled natively,
// keyboard-accessible for free.

import { useState } from 'react';

import type { ChatItem, DiffHunk } from '@vsagent/protocol';

import { Markdown } from './markdown.js';
import { vscodeApi } from './bridge.js';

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

function ToolView({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): JSX.Element {
  const arg = primaryArg(item.name, item.input);
  const filePath = item.file?.filePath;
  const patch = item.file?.structuredPatch;
  return (
    <details className={`item tool tool-${item.status}`}>
      <summary>
        <span className={`glyph status-${item.status}`}>{statusGlyph(item.status)}</span>
        <span className="tool-name">{item.name}</span>
        {arg.length > 0 && <span className="tool-arg">{truncateMiddle(arg, 90)}</span>}
      </summary>
      <div className="tool-body">
        {renderInput(item)}
        {filePath !== undefined && (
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
            {patch !== undefined && patch.length > 0 && (
              <a
                href="#"
                className="open-diff"
                onClick={(e) => {
                  e.preventDefault();
                  const message: {
                    type: 'openDiff';
                    path: string;
                    toolUseId: string;
                    timestamp?: string;
                  } = { type: 'openDiff', path: filePath, toolUseId: item.id };
                  if (item.timestamp !== undefined) message.timestamp = item.timestamp;
                  vscodeApi().postMessage(message);
                }}
              >
                open diff
              </a>
            )}
          </div>
        )}
        {patch !== undefined && patch.length > 0 && <DiffView hunks={patch} />}
        {item.result?.stdout !== undefined && (
          <pre className="stdout">{item.result.stdout}</pre>
        )}
        {item.result?.stderr !== undefined && (
          <pre className="stderr">{item.result.stderr}</pre>
        )}
        {item.result?.text !== undefined && <pre className="stdout">{item.result.text}</pre>}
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

export function DiffView({ hunks }: { hunks: DiffHunk[] }): JSX.Element {
  return (
    <div className="diff">
      {hunks.map((hunk, i) => (
        <div key={i} className="hunk">
          <div className="hunk-header">
            @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          {hunk.lines.map((line, j) => (
            <div
              key={j}
              className={
                line.startsWith('+') ? 'line add' : line.startsWith('-') ? 'line del' : 'line ctx'
              }
            >
              {line}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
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

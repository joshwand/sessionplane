// Browser fixture for the background-work dock: dark, light, and forced-colour
// runs can load this production component without a daemon connection.
import { createRoot } from 'react-dom/client';
import type { DetachedJob, TaskNode } from '@sessionplane/protocol';
import { BackgroundWorkDock } from '../src/BackgroundWorkDock.js';
import '../src/style.css';

const task: TaskNode = { ref: { rootSessionId: 'root', taskKey: 'watcher-agent' }, parent: null, parentage: 'verified', provider: 'claude', lifetime: 'background', relationToOwnerTurn: 'non-blocking', observation: 'live', revision: '1', summary: { taskId: 'watcher-agent', kind: 'subagent', label: 'Watch integration suite', state: 'running' }, control: { canStop: false, canOpenTranscript: true, stopScope: 'unknown' } };
const job: DetachedJob = { jobId: 'build', kind: 'watcher', ownership: 'managed', label: 'Webview build', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', state: 'running', provenance: { createdBy: 'agent', task: task.ref }, control: { canStop: true, canOpenTerminal: true }, output: { startCursor: '0', endCursor: '18', retainedBytes: 18, retainedLines: 1, unreadBytes: 18, unreadLines: 1 }, sampling: { mode: 'manual', sampledCursor: '0', lastSampleResult: 'ok' }, command: { executable: 'pnpm', args: ['test'], display: 'pnpm test' } };
const state = { tasks: [task], jobs: [job], discoveryComplete: true, taskTree: 'ready' as const, detachedJobs: 'ready' as const, stale: false, refreshRequired: false, taskFactsStale: false, jobFactsStale: false };
document.documentElement.style.cssText = '--vscode-editor-background:#181818;--vscode-editor-foreground:#ccc;--vscode-panel-border:#383838;--vscode-textLink-foreground:#8ba8c4;--vscode-editor-font-family:monospace;--vscode-font-size:14px;--vscode-font-family:Arial;--vscode-descriptionForeground:#999;--vscode-input-background:#222;--vscode-sideBar-background:#181818;--vscode-list-hoverBackground:#252525';
document.body.style.cssText = 'margin:24px;background:#181818;color:#ccc';
createRoot(document.getElementById('root')!).render(<BackgroundWorkDock state={state} output={{ build: { chunks: [{ stream: 'stdout', text: 'watching…', start: '0', end: '9', at: '2026-01-01T00:00:00Z' }], truncated: false, hasMore: false, end: '9' }}} onReadOutput={() => {}} onOpenTranscript={() => {}} />);

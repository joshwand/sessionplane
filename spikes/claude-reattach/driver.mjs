// node driver.mjs <phase> <dir>
// phases: first  - start supervisor+CLI, run one turn, exit (CLI survives)
//         second - new process attaches to the live CLI, runs a further turn
//         perm1  - start supervisor+CLI, turn that triggers can_use_tool, exit without answering
//         perm2  - new process attaches, supervisor replays pending can_use_tool, driver answers it
// env: INTERCEPT=1 makes the supervisor answer the SDK's initialize from its cache
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const [phase, dir] = process.argv.slice(2);
const sockPath = path.join(dir, 'sock');
const here = path.dirname(new URL(import.meta.url).pathname);
const CLAUDE = '/Users/dev/.local/bin/claude';
const startsCli = phase === 'first' || phase === 'perm1';

function connectProc() {
  const ee = new EventEmitter();
  const stdin = new PassThrough(); const stdout = new PassThrough();
  const sock = new net.Socket();
  const proc = {
    stdin, stdout, killed: false, exitCode: null,
    kill() { sock.destroy(); proc.killed = true; return true; }, // detach only; never kills the CLI
    on: (e, f) => ee.on(e, f), once: (e, f) => ee.once(e, f), off: (e, f) => ee.off(e, f),
  };
  const hello = JSON.stringify({ interceptInit: process.env.INTERCEPT === '1', replayPending: phase === 'perm2' });
  let tries = 0;
  sock.once('connect', () => { sock.write(hello + '\n'); stdin.pipe(sock); sock.pipe(stdout); });
  sock.on('error', (err) => {
    if (tries++ < 100 && (err.code === 'ENOENT' || err.code === 'ECONNREFUSED')) setTimeout(() => sock.connect(sockPath), 50);
    else ee.emit('error', err);
  });
  sock.on('close', (hadErr) => { if (!hadErr) { stdout.end(); ee.emit('exit', 0, null); } });
  sock.connect(sockPath);
  return proc;
}

const prompts = {
  first: 'Reply with exactly: ONE',
  second: 'Reply with exactly: TWO',
  perm1: 'Use the Bash tool to run: echo permtest. Then reply DONE.',
  perm2: null,
};
let release; const gate = new Promise((r) => (release = r));
async function* input() {
  if (prompts[phase]) yield { type: 'user', message: { role: 'user', content: prompts[phase] }, parent_tool_use_id: null, session_id: '' };
  await gate;
}

const q = query({
  prompt: input(),
  options: {
    env: { ...process.env, ANTHROPIC_BASE_URL: process.env.MOCK_URL, ANTHROPIC_API_KEY: 'mock-key' }, model: 'haiku', settingSources: [], pathToClaudeCodeExecutable: CLAUDE,
    spawnClaudeCodeProcess: (o) => {
      if (startsCli) {
        fs.rmSync(dir, { recursive: true, force: true });
        spawn(process.execPath, [path.join(here, 'supervisor.mjs'), dir, o.cwd ?? process.cwd(), o.command, ...o.args],
          { detached: true, stdio: 'ignore', env: { ...process.env, ...o.env } }).unref();
      }
      return connectProc();
    },
    canUseTool: async (tool, inp, ctx) => {
      console.log('CANUSETOOL', tool, JSON.stringify(inp), 'toolUseID', ctx.toolUseID);
      if (phase === 'perm1') { console.log('exiting without answering'); process.exit(0); }
      return { behavior: 'allow', updatedInput: inp };
    },
  },
});
const t = setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 90000);
try {
  for await (const m of q) {
    console.log('MSG', m.type, m.subtype ?? '', m.type === 'result' ? JSON.stringify(m.result ?? m.errors) : '');
    if (m.type === 'assistant') console.log('  assistant:', JSON.stringify(m.message.content).slice(0, 200));
    if (m.type === 'result') { release(); clearTimeout(t); break; }
  }
  console.log('phase done');
} catch (e) { console.log('QUERY ERROR', e.message); }
process.exit(0);

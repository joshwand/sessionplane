// Throwaway supervisor: node supervisor.mjs <dir> <cwd> <command> [args...]  (env inherited)
// Holds the CLI's stdio, logs raw lines to <dir>/wire.log, serves unix socket <dir>/sock.
// Client protocol: first line from a client is a JSON hello {interceptInit, replayPending}; after that
// the socket is a raw stream-json pipe to the CLI (stdin) and from the CLI (stdout).
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const [dir, cwd, command, ...args] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });
const log = fs.createWriteStream(path.join(dir, 'wire.log'), { flags: 'a' });
const L = (tag, line) => log.write(`${new Date().toISOString()} ${tag} ${line}\n`);
const sockPath = path.join(dir, 'sock');
fs.rmSync(sockPath, { force: true });

const child = spawn(command, args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
L('SUP', `child pid ${child.pid} args ${JSON.stringify(args)}`);
fs.writeFileSync(path.join(dir, 'child.pid'), String(child.pid));
child.on('exit', (c, s) => { L('SUP', `child exit ${c} ${s}`); setTimeout(() => process.exit(0), 200); });
child.stderr.on('data', (d) => L('ERR', d.toString().trimEnd()));

const clients = new Set();
const pendingReq = new Map(); // request_id -> stdout line (control_request from CLI not yet answered)
let initReqId = null;
let initRespLine = null;

let outBuf = '';
child.stdout.on('data', (d) => {
  outBuf += d.toString();
  let i;
  while ((i = outBuf.indexOf('\n')) >= 0) {
    const line = outBuf.slice(0, i); outBuf = outBuf.slice(i + 1);
    L('OUT', line);
    try {
      const m = JSON.parse(line);
      if (m.type === 'control_request') pendingReq.set(m.request_id, line);
      if (m.type === 'control_response' && m.response?.request_id === initReqId && !initRespLine) initRespLine = line;
    } catch {}
    for (const c of clients) c.write(line + '\n');
  }
});

const server = net.createServer((sock) => {
  let buf = ''; let attached = false; let opts = {};
  sock.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!attached) {
        opts = JSON.parse(line); attached = true; clients.add(sock);
        L('SUP', `client attached ${line}`);
        if (opts.replayPending) for (const [id, l] of pendingReq) { L('SUP', `replay pending ${id}`); sock.write(l + '\n'); }
        continue;
      }
      L('IN ', line);
      let m; try { m = JSON.parse(line); } catch {}
      if (m?.type === 'control_request' && m.request?.subtype === 'initialize') {
        if (!initReqId) initReqId = m.request_id;
        else if (opts.interceptInit && initRespLine) {
          const r = JSON.parse(initRespLine); r.response.request_id = m.request_id;
          L('SUP', `intercepted initialize ${m.request_id}, answering from cache`);
          sock.write(JSON.stringify(r) + '\n'); continue;
        }
      }
      if (m?.type === 'control_response') pendingReq.delete(m.response?.request_id);
      child.stdin.write(line + '\n');
    }
  });
  sock.on('close', () => { clients.delete(sock); L('SUP', 'client detached'); });
  sock.on('error', () => {});
});
server.listen(sockPath, () => L('SUP', 'listening'));

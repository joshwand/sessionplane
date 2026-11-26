// Runs inside the sandbox: spawns the bundled MCP server over stdio, drives it
// with raw JSON-RPC, and prints one JSON result line. No dependencies.
// Usage: node live-client.mjs <bundle.mjs> <terminalCenterDisplayX> <terminalCenterDisplayY> <text>
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const [bundle, cxArg, cyArg, text] = process.argv.slice(2);
const SETTLE_MS = 1500;
const server = spawn(process.execPath, [bundle], { stdio: ["pipe", "pipe", "inherit"] });
const pending = new Map();
let nextId = 1;
createInterface({ input: server.stdout }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined) pending.get(msg.id)?.(msg);
});
const send = (obj) => server.stdin.write(`${JSON.stringify(obj)}\n`);
const request = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
const call = async (name, args = {}) => {
  const r = await request("tools/call", { name, arguments: args });
  if (r.error || r.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(r.error ?? r.result)}`);
  return r.result.content;
};
const textOf = (content) => content.find((c) => c.type === "text").text;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await request("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "live-client", version: "0" },
});
send({ jsonrpc: "2.0", method: "notifications/initialized" });
const tools = (await request("tools/list", {})).result.tools.map((t) => t.name);

const first = await call("screenshot", { label: "before" });
const m = /saved (\S+) \((\d+)x(\d+)\); image shown is (\d+)x(\d+)/.exec(textOf(first));
const [, path1, dw, dh, iw, ih] = m;
const imageX = Math.round((Number(cxArg) * Number(iw)) / Number(dw));
const imageY = Math.round((Number(cyArg) * Number(ih)) / Number(dh));
await call("click", { x: imageX, y: imageY });
await call("type", { text });
await call("key", { keys: "Return" });
await call("wait", { ms: SETTLE_MS });
const second = await call("screenshot", { label: "after-typing" });
const path2 = /saved (\S+)/.exec(textOf(second))[1];
console.log(
  JSON.stringify({ tools, path1, path2, display: [dw, dh], image: [iw, ih], clickedImage: [imageX, imageY] }),
);
server.kill();

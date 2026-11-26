import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFile } from "node:child_process";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { ComputerUse, schemas, type Deps, type ToolResult } from "./core.js";

const ARTIFACT_DIR_ENV = "VERIFY_ARTIFACT_DIR";
const DEFAULT_ARTIFACT_DIR = "/home/user/artifacts";
const EXEC_TIMEOUT_MS = 30_000;
const EXEC_MAX_BUFFER = 64 * 1024 * 1024;
const execFileAsync = promisify(execFile);

const deps: Deps = {
  exec: async (file, args) => {
    const r = await execFileAsync(file, args, {
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: EXEC_MAX_BUFFER,
      encoding: "buffer",
    });
    return { stdout: r.stdout };
  },
  fs: {
    mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
    readFile,
    list: (dir) => readdir(dir).catch(() => []),
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  artifactDir: process.env[ARTIFACT_DIR_ENV] ?? DEFAULT_ARTIFACT_DIR,
  display: process.env.DISPLAY,
};

const cu = new ComputerUse(deps);
const server = new McpServer({ name: "computer-use", version: "0.1.0" });

const guard =
  <A>(fn: (a: A) => Promise<ToolResult>) =>
  async (a: A): Promise<ToolResult> => {
    try {
      return await fn(a);
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] };
    }
  };

server.registerTool("screenshot", { description: "Capture the display. Also saves the full-resolution PNG to the artifact directory; the saved path is returned.", inputSchema: schemas.screenshot }, guard((a) => cu.screenshot(a)));
server.registerTool("click", { description: "Click at (x, y) in the latest screenshot's pixel space.", inputSchema: schemas.click }, guard((a) => cu.click(a)));
server.registerTool("type", { description: "Type text into the focused window.", inputSchema: schemas.type }, guard((a) => cu.type(a)));
server.registerTool("key", { description: "Press keys in xdotool syntax, e.g. ctrl+shift+p or Return. Space-separate to press several in sequence.", inputSchema: schemas.key }, guard((a) => cu.key(a)));
server.registerTool("scroll", { description: "Scroll at (x, y) in the latest screenshot's pixel space.", inputSchema: schemas.scroll }, guard((a) => cu.scroll(a)));
server.registerTool("move", { description: "Move the pointer to (x, y) in the latest screenshot's pixel space.", inputSchema: schemas.move }, guard((a) => cu.move(a)));
server.registerTool("wait", { description: "Pause for ms milliseconds (capped).", inputSchema: schemas.wait }, guard((a) => cu.wait(a)));

await server.connect(new StdioServerTransport());

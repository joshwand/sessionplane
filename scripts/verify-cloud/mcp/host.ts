import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Sandbox } from "@e2b/desktop";
import { ComputerUse, schemas, type ToolResult } from "./core.js";
import { makeHostDeps, type RemoteSandbox } from "./host-adapter.js";

const SANDBOX_ID_ENV = "E2B_SANDBOX_ID";
const ARTIFACT_DIR_ENV = "VERIFY_ARTIFACT_DIR";
const SANDBOX_DISPLAY = ":0";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}

const sandbox = await Sandbox.connect(requireEnv(SANDBOX_ID_ENV));
const cu = new ComputerUse(
  makeHostDeps(sandbox as unknown as RemoteSandbox, requireEnv(ARTIFACT_DIR_ENV), SANDBOX_DISPLAY),
);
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

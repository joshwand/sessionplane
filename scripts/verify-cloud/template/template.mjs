// E2B template definition for cloud verification runs: the stock desktop
// template plus VS Code, Node, pnpm and the Claude Code CLI. No credentials,
// VSIX or MCP server are baked in; the run script uploads those per run.
import { Template } from "e2b";

export const TEMPLATE_NAME = "sessionplane-verify";
export const BASE_TEMPLATE = "desktop";
export const CPU_COUNT = 4;
export const MEMORY_MB = 8192;
export const VSCODE_VERSION = "1.105.1";
export const VSCODE_URL = `https://update.code.visualstudio.com/${VSCODE_VERSION}/linux-x64/stable`;
export const VSCODE_INSTALL_DIR = "/opt/vscode";
export const VSCODE_LINK = "/usr/local/bin/code";
export const NODE_MAJOR = "22";
export const NODESOURCE_SETUP_URL = `https://deb.nodesource.com/setup_${NODE_MAJOR}.x`;
export const PNPM_VERSION = "10.12.1";
export const CLAUDE_CODE_VERSION = "2.1.332";

export const template = Template()
  .fromTemplate(BASE_TEMPLATE)
  .setUser("root")
  .runCmd([
    `curl -fsSL '${VSCODE_URL}' -o /tmp/vscode.tar.gz`,
    `mkdir -p ${VSCODE_INSTALL_DIR}`,
    `tar -xzf /tmp/vscode.tar.gz -C ${VSCODE_INSTALL_DIR} --strip-components=1`,
    `rm -f /tmp/vscode.tar.gz`,
    `ln -sf ${VSCODE_INSTALL_DIR}/bin/code ${VSCODE_LINK}`,
  ])
  .runCmd([
    `curl -fsSL '${NODESOURCE_SETUP_URL}' | bash -`,
    "apt-get install -y nodejs",
    "apt-get clean",
    "rm -rf /var/lib/apt/lists/*",
  ])
  .runCmd([
    `npm install -g pnpm@${PNPM_VERSION} @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}`,
  ])
  .setUser("user");

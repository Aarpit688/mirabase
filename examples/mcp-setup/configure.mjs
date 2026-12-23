// Writes the MCP config for Claude Code and VS Code (.mcp.json) and Cursor (.cursor/mcp.json) in this folder, for the
// API in MIRABASE_API_URL, and prints Cursor's one-click link. No file contains the key: each client reads the agent's
// own key from AGENT_KEY in your environment. AGENT_KEY, not MIRABASE_API_KEY: a shell that holds the root key in
// MIRABASE_API_KEY must not hand it to a client. Cursor reads a copy, AGENT_AUTH: its Agents Window on macOS and Linux
// does not pass a variable whose name ends in _KEY to MCP servers (docs/mcp.md, "Cursor").
import { mkdirSync, writeFileSync } from "node:fs";
import { installAssets } from "@mirabase/mcp";

const url = `${(process.env.MIRABASE_API_URL ?? "https://api.mirabase.io").replace(/\/$/u, "")}/mcp`;
const assets = installAssets({ url, keyEnv: "AGENT_KEY" });
const { cursor } = installAssets({ url, keyEnv: "AGENT_AUTH" });
const write = (path, value) => {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`wrote ${path}`);
};
write(".mcp.json", assets.claudeCode.projectConfig);
mkdirSync(".cursor", { recursive: true });
write(".cursor/mcp.json", cursor.config);
console.log(`\nClaude Code, for every project:\n  ${assets.claudeCode.command.replace("--transport http", "--transport http --scope user")}`);
console.log(`Cursor, one click:\n  ${cursor.link}`);
console.log(`For Cursor, add this line to your shell profile, below the line that sets AGENT_KEY:\n  export AGENT_AUTH="$AGENT_KEY"`);
console.log(`Claude Desktop (claude_desktop_config.json):\n${JSON.stringify(assets.claudeDesktop.config, null, 2)}`);

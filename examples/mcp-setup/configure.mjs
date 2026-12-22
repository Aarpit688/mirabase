// Writes the MCP config for Claude Code and VS Code (.mcp.json) and Cursor (.cursor/mcp.json) in this folder, for the
// API in MIRABASE_API_URL, and prints Cursor's one-click link. No file contains the key: each client reads the agent's
// own key from AGENT_KEY in your environment. AGENT_KEY, not MIRABASE_API_KEY: a shell that holds the root key in
// MIRABASE_API_KEY must not hand it to a client.
import { mkdirSync, writeFileSync } from "node:fs";
import { installAssets } from "@mirabase/mcp";

const url = `${(process.env.MIRABASE_API_URL ?? "https://api.mirabase.io").replace(/\/$/u, "")}/mcp`;
const assets = installAssets({ url, keyEnv: "AGENT_KEY" });
const write = (path, value) => {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`wrote ${path}`);
};
write(".mcp.json", assets.claudeCode.projectConfig);
mkdirSync(".cursor", { recursive: true });
write(".cursor/mcp.json", assets.cursor.config);
console.log(`\nClaude Code, for every project:\n  ${assets.claudeCode.command.replace("--transport http", "--transport http --scope user")}`);
console.log(`Cursor, one click:\n  ${assets.cursor.link}`);
console.log(`Claude Desktop (claude_desktop_config.json):\n${JSON.stringify(assets.claudeDesktop.config, null, 2)}`);

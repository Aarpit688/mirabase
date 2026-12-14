// Real `@ai-hero/sandcastle` runner wired to Mirabase persistent memory.
//
// Prerequisites:
//   1. A running Mirabase engine (starter on http://127.0.0.1:4010, source stack on 4379, or Mirabase Cloud)
//      with MIRABASE_API_KEY in `.env` on the host (to open/ensure the repository Space).
//   2. Sandcastle configured in your target repo, with `.sandcastle/.env` holding the agent login and a
//      Space-scoped AGENT_KEY (never the root key; see docs/mcp.md).
//
//   pnpm sandcastle
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { claudeCode, codex, opencode, type AgentProvider, type SandboxProvider } from "@ai-hero/sandcastle";
import { bwrap } from "@ai-hero/sandcastle/sandboxes/bwrap";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { noSandbox } from "@ai-hero/sandcastle/sandboxes/no-sandbox";

import { SandcastleMemory, type SandboxMcpConfig } from "./sandcastle-memory.ts";

function detectRepository(): string {
  if (process.env.MIRABASE_PROJECT) return process.env.MIRABASE_PROJECT;
  try {
    const remote = execFileSync("git", ["config", "--get", "remote.origin.url"], { encoding: "utf8" }).trim();
    if (remote !== "") return remote;
  } catch {
    // Not inside a git repo with origin.
  }
  return basename(process.cwd());
}

function buildAgent(kind: string, model: string, mcp: SandboxMcpConfig, cwd: string): AgentProvider {
  switch (kind) {
    case "codex":
      return codex(model, { config: mcp.codex });
    case "opencode":
      return opencode(model, { config: mcp.opencode });
    default: {
      // Write a project-local `.sandcastle/mcp.json` that references `${AGENT_KEY}` (never a literal secret)
      // and pass it to Claude Code via `--mcp-config` so the sandbox connects over HTTP `/mcp/lean`.
      const sandcastleDir = join(cwd, ".sandcastle");
      mkdirSync(sandcastleDir, { recursive: true });
      writeFileSync(join(sandcastleDir, "mcp.json"), `${JSON.stringify(mcp.claudeCode, null, 2)}\n`, "utf8");
      return claudeCode(model, { extraArgs: ["--mcp-config", ".sandcastle/mcp.json"] });
    }
  }
}

function buildSandbox(kind: string, mcp: SandboxMcpConfig): SandboxProvider {
  switch (kind) {
    case "bwrap":
      return bwrap();
    case "no-sandbox":
      return noSandbox();
    default:
      return docker(mcp.dockerRunArgs.length > 0 ? { runArgs: mcp.dockerRunArgs } : undefined);
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const sandboxKind = process.env.SANDCASTLE_SANDBOX ?? "docker";
const agentKind = process.env.SANDCASTLE_AGENT ?? "claude-code";
const model = process.env.SANDCASTLE_MODEL ?? (agentKind === "codex" ? "gpt-5.4" : "sonnet");
const task = process.env.SANDCASTLE_TASK ?? "Review the repository structure and record one architectural decision.";

const memory = await SandcastleMemory.open(detectRepository());
const mcp = memory.mcpConfig({ forDocker: sandboxKind === "docker" });
const { runResult, brief, recorded } = await memory.runWithMemory({
  task,
  run: {
    agent: buildAgent(agentKind, model, mcp, process.cwd()),
    sandbox: buildSandbox(sandboxKind, mcp),
    promptFile: join(here, "prompt.md"),
    promptArgs: { TASK: task },
  },
});

console.log(`Space: ${memory.repository} (${await memory.client.spaceId()})`);
console.log(`Brief: ${brief.degraded ? `degraded (${brief.error ?? "unavailable"})` : `${brief.tokensUsed} tokens`}`);
console.log(`Commits: ${runResult.commits.map((commit) => commit.sha).join(", ") || "(none)"}`);
console.log(`Recorded decisions: ${recorded.decisions.map((item) => item.path).join(", ") || "(none)"}`);
console.log(`Recorded session: ${recorded.sessionEntryId ?? "(none)"}`);

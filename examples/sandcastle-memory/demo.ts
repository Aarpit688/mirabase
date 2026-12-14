// Demonstrates persistent memory across two ephemeral Sandcastle runs:
//   Run 1 (simulated isolated E2B sandbox): implements retry middleware, records an ADR and a pinned preference.
//   Run 2 (simulated isolated Vercel sandbox): starts in a fresh sandbox with no local session to resume, receives
//   Run 1's decisions and preferences in its brief, and answers "why?" with the versioned ADR cited.
//
//   node --env-file-if-exists=.env demo.ts            (pnpm start)
//   node --env-file-if-exists=.env demo.ts --check    (pnpm e2e)
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { claudeCode, codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { Mirabase } from "@mirabase/sdk/developer";

import {
  SandcastleMemory,
  type RunMemoryOutcome,
  type SandcastleRunner,
} from "./sandcastle-memory.ts";

export interface DemoOptions {
  readonly root: Mirabase;
  readonly baseUrl?: string;
  readonly repository?: string;
  readonly check?: boolean;
  readonly log?: (line: string) => void;
}

function scriptedRunner(branch: string, sha: string, outcome: RunMemoryOutcome): SandcastleRunner {
  return async (options) => ({
    iterations: [{}],
    stdout: `<mirabase_memory>${JSON.stringify(outcome)}</mirabase_memory>`,
    commits: [{ sha }],
    branch,
    output: options.output === undefined ? undefined : outcome,
  });
}

export async function runDemo({ root, baseUrl, repository, check = false, log = console.log }: DemoOptions) {
  const fail = (message: string): never => {
    throw new Error(message);
  };
  const memory = await SandcastleMemory.open(repository ?? `example/sandcastle-payments-${Date.now()}`, {
    root,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
  log(`Space for ${memory.repository}: ${await memory.client.spaceId()}`);

  const mcp = memory.mcpConfig({ forDocker: true });
  log(`Sandbox HTTP MCP endpoint (no stdio child process): ${mcp.url}`);

  // Run 1: AFK agent works in an isolated sandbox and records its architectural decision + convention.
  const dockerSandbox = docker(mcp.dockerRunArgs.length > 0 ? { runArgs: mcp.dockerRunArgs } : undefined);
  const run1 = await memory.runWithMemory(
    {
      runId: "isolated-e2b-1",
      task: "Add payment gateway retry middleware",
      run: {
        agent: claudeCode("sonnet", { extraArgs: ["--mcp-config", ".sandcastle/mcp.json"] }),
        sandbox: dockerSandbox,
        prompt: "Add retry middleware for payment gateway timeouts and commit the change.",
      },
    },
    scriptedRunner("agent/payment-retries", "a1b2c3d", {
      summary: "Added jittered retry middleware keyed by order idempotency keys.",
      decisions: [
        {
          title: "Key payment retries by order idempotency key",
          context: "Gateway timeouts caused duplicate charges when retries sent fresh request ids.",
          decision: "Derive each retry's Idempotency-Key from order_id + purpose and cap at 3 jittered retries.",
          consequences: "Keys must remain stored on the order record for 30 days.",
        },
      ],
      preferences: ["Never spawn stdio MCP servers inside Sandcastle sandboxes; use HTTP /mcp/lean."],
      lessons: ["Freeze fake timers per test so backoff tests stay deterministic."],
    }),
  );
  log(`run 1 recorded ADR: ${run1.recorded.decisions[0]?.path} (${run1.recorded.decisions[0]?.versionId})`);

  // Run 2: A brand-new isolated sandbox has no local session to resume, yet starts with Run 1's memory brief.
  const run2 = await memory.runWithMemory(
    {
      runId: "isolated-vercel-2",
      task: "Add partial refund endpoint calling the payment gateway",
      run: {
        agent: codex("gpt-5.4", { config: mcp.codex }),
        sandbox: dockerSandbox,
        promptFile: "./prompt.md",
        promptArgs: { TASK: "Add partial refund endpoint calling the payment gateway" },
      },
    },
    scriptedRunner("agent/partial-refunds", "d4e5f6a", {
      summary: "Implemented partial refund endpoint reusing the order idempotency key convention from ADR 0001.",
      lessons: ["Reused the retry helper rather than duplicating backoff logic."],
    }),
  );
  log(`run 2 brief (${run2.brief.tokensUsed} tokens):\n${run2.brief.block}`);

  const why = await memory.why("Why do payment retries use idempotency keys?");
  log(`why: ${why.text}`);
  for (const [index, citation] of why.citations.entries()) {
    log(`  [${index + 1}] ${citation.path} @ ${citation.versionId}`);
  }

  if (check) {
    if (run1.recorded.decisions.length !== 1) fail("run 1 did not record the decision ADR");
    if (run2.brief.degraded) fail("run 2 brief degraded unexpectedly");
    if (!/idempotency/iu.test(run2.brief.text)) fail("run 2 brief did not carry run 1's retry decision");
    if (!/Never spawn stdio MCP servers/iu.test(run2.brief.text)) fail("run 2 brief did not carry run 1's pinned preference");
    if (!why.answered) fail("why question was not answered");
    if (!why.citations.some((citation) => citation.path === run1.recorded.decisions[0]?.path)) {
      fail("why answer did not cite run 1's decision file");
    }
    log("e2e passed");
  }

  return { memory, mcp, run1, run2, why };
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const baseUrl = process.env.MIRABASE_API_URL;
  await runDemo({
    root: new Mirabase(baseUrl === undefined ? {} : { baseUrl }),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    check: process.argv.includes("--check"),
  });
}

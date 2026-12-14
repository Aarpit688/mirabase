# Persistent memory for Sandcastle agents

Persistent, self-hosted project memory for [`@ai-hero/sandcastle`](https://github.com/mattpocock/sandcastle) coding agents.

Sandcastle runs coding agents autonomously inside sandboxes (Docker, Podman, Bubblewrap, Seatbelt, E2B, Modal, Daytona, Vercel Sandbox, Fly.io Sprites). Every iteration starts with a fresh context window, and isolated cloud sandboxes cannot resume local agent sessions after teardown.

`SandcastleMemory` (`sandcastle-memory.ts`) puts one isolated Mirabase Space (`ext:repo-<slug>-<hash>`) beside Sandcastle:

1. **Before `run()`** — recalls a budget-capped coding brief (`purpose: "coding"`, `render: "compact"`, `maxRetries: 0`), wraps it in `<mirabase_context>` with angle brackets escaped so stored text cannot inject prompt instructions, and degrades fail-open on timeout or outage so an AFK run never aborts.
2. **Inside the sandbox** — `mcpConfig()` emits typed configs for `codex({ config })`, `opencode({ config })`, and Claude Code (`.sandcastle/mcp.json` passed via `--mcp-config`) pointing at Mirabase's streamable HTTP `/mcp/lean` endpoint. Because there is no stdio MCP child process, nothing inherits stdout and triggers Sandcastle's hanging-process timeout. It defaults to `AGENT_KEY` so the sandbox receives a Space-scoped agent key rather than the host's root key (see [docs/mcp.md](../../docs/mcp.md#give-the-agent-its-own-key)). Setting `forDocker: true` rewrites local `127.0.0.1` / `localhost` URLs to `host.docker.internal` and emits `dockerRunArgs: ["--add-host=host.docker.internal:host-gateway"]` for Linux Docker hosts.
3. **After `run()`** — captures Sandcastle's structured output (`Output.object({ tag: "mirabase_memory", schema: runMemorySchema })`) along with `result.commits` and `result.branch`, writes decisions as race-safe versioned ADRs (`/decisions/NNNN-<slug>.md` with `If-None-Match: *`), pins standing preferences, and stores the run summary with secrets redacted (`redactSecrets: true`). If the agent omits or breaks `<mirabase_memory>` (`StructuredOutputError`) or Mirabase is briefly unreachable, `runWithMemory()` degrades fail-open by default so `runResult.commits` are never lost.

## Run it

```sh
# once, from the repository root: pack @mirabase/sdk and install the examples workspace
node examples/scripts/setup.mjs

cd examples/sandcastle-memory
pnpm test                        # offline unit/integration tests against test/mock-api.ts (no Docker, no model)
pnpm typecheck                   # strict TypeScript check against real @ai-hero/sandcastle and @mirabase/sdk types
```

Against a live Mirabase engine (starter on `http://127.0.0.1:4010`, source stack on `http://127.0.0.1:4379`, or Mirabase Cloud when `MIRABASE_API_URL` is unset):

```sh
cp .env.example .env             # fill in MIRABASE_API_URL (optional for Cloud) and MIRABASE_API_KEY
pnpm start                       # two simulated isolated Sandcastle runs sharing one Mirabase Space
pnpm e2e                         # the same, with assertions
```

To drive a real Sandcastle sandbox (`docker()`, `bwrap()` or `noSandbox()`) with `claudeCode()`, `codex()` or `opencode()`:

```sh
# ensure your target repo has `.sandcastle/.env` with your agent login + a Space-scoped AGENT_KEY
pnpm sandcastle
```

## Wiring into your own `.sandcastle/main.mts`

```ts
import { codex } from "@ai-hero/sandcastle";
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";
import { SandcastleMemory } from "./sandcastle-memory.ts";

const memory = await SandcastleMemory.open("git@github.com:acme/payments.git");
const mcp = memory.mcpConfig({ forDocker: true });

const { runResult, brief, recorded } = await memory.runWithMemory({
  task: "Add partial refund endpoint",
  run: {
    agent: codex("gpt-5.4", { config: mcp.codex }),
    sandbox: docker({ runArgs: mcp.dockerRunArgs }),
    promptFile: "./prompt.md",
    promptArgs: { TASK: "Add partial refund endpoint" },
  },
});
```

- **Works with every Sandcastle sandbox provider.** Because recall and post-run persistence run on the host around `run()` and in-sandbox access uses streamable HTTP `/mcp/lean`, the same code works across local (`bwrap`, `seatbelt`, `docker`, `podman`) and isolated cloud sandboxes (`e2b`, `modal`, `daytona`, `vercel`, `sprites`).
- **Zero extra schema dependencies.** `runMemorySchema` implements Standard Schema v1 (`@standard-schema/spec`), so `Output.object({ tag: "mirabase_memory", schema: runMemorySchema })` works without pulling Zod into your runner script.
- **Multi-iteration safe.** When `maxIterations > 1`, `runWithMemory()` still injects `MIRABASE_BRIEF` and records commits/branch summaries without attaching `Output.object()` (which Sandcastle restricts to single-iteration runs).

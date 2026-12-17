#!/usr/bin/env node
// Rewrites docs/agent-guide.json from the engine's agent guide (apps/mirabase-engine/src/cloud-api/mcp/agent-guide.ts).
// The guide is TypeScript, so the write is done by its own test with UPDATE_AGENT_GUIDE=1; without it that test only
// compares, which is how CI notices a guide change that was not regenerated.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const engine = resolve(import.meta.dirname, '../../apps/mirabase-engine')
const run = spawnSync('pnpm', ['exec', 'vitest', 'run', 'src/cloud-api/mcp/agent-guide.test.ts'], {
  cwd: engine, stdio: 'inherit', env: { ...process.env, UPDATE_AGENT_GUIDE: '1' },
})
process.exit(run.status ?? 1)
